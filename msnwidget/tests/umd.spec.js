import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const output = resolve('dist-lib');
const bundlePath = resolve(output, 'msnwidget.umd.min.js');
const stylesheetPath = resolve(output, 'msnwidget.css');
const require = createRequire(resolve('package.json'));

async function loadUmd(page) {
  await page.setContent(`
    <!doctype html>
    <html>
      <head><style>html, body, #host { width: 100%; height: 100%; margin: 0; }</style></head>
      <body><div id="host" style="width: 900px; height: 700px"></div></body>
    </html>
  `);
  await page.addStyleTag({ path: stylesheetPath });
  await page.addScriptTag({ path: bundlePath });
}

test('built UMD is a standalone classic-script browser distribution', async ({ page }) => {
  const pageErrors = [];
  const failedRequests = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('requestfailed', (request) => failedRequests.push(request.url()));

  const files = (await readdir(output)).sort();
  expect(files).toEqual([
    'THIRD_PARTY_LICENSES.md',
    'build-info.json',
    'msnwidget.css',
    'msnwidget.es.min.js',
    'msnwidget.iife.min.js',
    'msnwidget.umd.min.cjs',
    'msnwidget.umd.min.js',
  ]);

  const bundle = await readFile(bundlePath, 'utf8');
  expect(bundle).not.toMatch(/\bimport\s*\(\s*["']/);
  expect(bundle).not.toMatch(/(?:^|[^\w$])require\s*\(\s*["']/);
  const buildInfo = JSON.parse(await readFile(resolve(output, 'build-info.json'), 'utf8'));
  expect(buildInfo.package).toBe('msnwidget');
  expect(buildInfo.outputSha256['msnwidget.umd.min.js']).toBe(
    createHash('sha256').update(bundle).digest('hex'),
  );
  expect(buildInfo.outputSha256['msnwidget.css']).toBe(
    createHash('sha256').update(await readFile(stylesheetPath)).digest('hex'),
  );
  expect(buildInfo.outputSha256['msnwidget.umd.min.cjs']).toBe(
    createHash('sha256').update(await readFile(resolve(output, 'msnwidget.umd.min.cjs'))).digest('hex'),
  );
  expect(require('msnwidget').msnWidget).toBeDefined();

  await loadUmd(page);
  expect(await page.evaluate(() => typeof window.msnwidget?.msnWidget)).toBe('function');

  // Empty widgets still mount the root and prove that the emitted CSS loaded.
  const emptyWidget = await page.evaluate(() => {
    window.emptyWidget = window.msnwidget.msnWidget(document.querySelector('#host'));
    return Boolean(document.querySelector('#host .msnw'));
  });
  expect(emptyWidget).toBe(true);
  const css = await page.locator('#host .msnw').evaluate((element) => ({
    display: getComputedStyle(element).display,
    borderTopWidth: getComputedStyle(element).borderTopWidth,
  }));
  expect(css.display).toBe('flex');
  expect(css.borderTopWidth).toBe('2px');
  const initialPlotWidth = Number(await page.locator('#host .msnw-canvas').getAttribute('width'));
  await page.locator('#host').evaluate((element) => {
    element.style.width = '700px';
  });
  await expect.poll(async () => Number(await page.locator('#host .msnw-canvas').getAttribute('width'))).not.toBe(initialPlotWidth);

  const fastaSamples = await page.evaluate(async () => {
    await window.emptyWidget.load({
      fasta: '>a\nACGT\n>b\nACGA\n>c\nTCGA',
      metadata: [
        { id: 'a', population: 'North' },
        { id: 'b', population: 'South' },
        { id: 'c', population: 'North' },
      ],
    });
    return window.emptyWidget.getState().stats.samples;
  });
  expect(fastaSamples).toBe(3);
  await expect(page.locator('#host [data-network-tab="mlg"]')).toBeVisible();
  await page.locator('#host [data-network-tab="haplotype"]').click();
  await expect(page.locator('#host [data-control="median-epsilon"]')).toBeVisible();

  const samples = await page.evaluate(async () => {
    await window.emptyWidget.load({
      distanceMatrix: {
        ids: ['x', 'y'],
        matrix: [[0, 4], [4, 0]],
        type: 'distance',
        title: 'SNP differences',
        unit: 'SNPs',
      },
    });
    const graph = window.emptyWidget.getGraph();
    return {
      samples: window.emptyWidget.getState().stats.samples,
      weight: graph.getEdgeAttribute(graph.edges()[0], 'weight'),
      threshold: window.emptyWidget.getState().threshold,
    };
  });
  expect(samples.samples).toBe(2);
  expect(samples.weight).toBe(4);
  expect(samples.threshold).toBeNull();
  expect(await page.evaluate(() => {
    try {
      window.emptyWidget.setThreshold(0.9);
      return false;
    } catch (error) {
      return /setDistanceCutoff/.test(error.message);
    }
  })).toBe(true);
  await page.locator('#host [data-control="measure-title"]').selectOption('Custom');
  await page.locator('#host [data-control="measure-title-custom"]').fill('Raw SNP distances');
  await page.locator('#host [data-control="measure-title-custom"]').dispatchEvent('change');

  for (const [format, signature] of [
    ['svg', '<svg'],
    ['png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
    ['pdf', '%PDF-'],
  ]) {
    const downloadPromise = page.waitForEvent('download');
    await page.evaluate((selectedFormat) => window.emptyWidget.exportPlot(selectedFormat), format);
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`minimum-spanning-network.${format}`);
    const file = await readFile(await download.path());
    expect(file.length).toBeGreaterThan(0);
    if (format === 'png') {
      expect(file.subarray(0, signature.length)).toEqual(signature);
    } else {
      expect(file.toString()).toContain(signature);
    }
    if (format === 'svg') {
      expect(file.toString()).toContain('Raw SNP distances');
      expect(file.toString()).toContain('SNPs');
    }
  }
  expect(pageErrors).toEqual([]);
  expect(failedRequests).toEqual([]);

  await page.evaluate(() => window.emptyWidget.destroy());
  await expect(page.locator('#host .msnw')).toHaveCount(0);
  await page.evaluate(() => {
    window.replacementWidget = window.msnwidget.msnWidget(
      document.querySelector('#host'),
      { fasta: '>one\nAAAA\n>two\nAAAT' },
    );
  });
  await page.evaluate(() => window.replacementWidget.ready);
  await expect(page.locator('#host .msnw')).toHaveCount(1);
  await page.evaluate(() => window.replacementWidget.destroy());
  await page.evaluate(() => {
    const datasets = [
      {
        name: 'FASTA dataset',
        fasta: '>f1\nAAAA\n>f2\nAAAT',
        metadata: [{ id: 'f1', group: 'north' }, { id: 'f2', group: 'south' }],
      },
      {
        name: 'Matrix dataset',
        distanceMatrix: { ids: ['m1', 'm2', 'm3'], matrix: [[0, 0.1, 0.3], [0.1, 0, 0.2], [0.3, 0.2, 0]] },
      },
    ];
    window.datasetWidget = window.msnwidget.msnWidget(document.querySelector('#host'), datasets);
  });
  await page.evaluate(() => window.datasetWidget.ready);
  await expect(page.locator('#host [data-control="dataset"] option')).toHaveText([
    'Choose a dataset',
    'FASTA dataset',
    'Matrix dataset',
  ]);
  await page.locator('#host [data-control="dataset"]').selectOption('1');
  await expect.poll(() => page.evaluate(() => window.datasetWidget.getState().stats.samples)).toBe(3);
  await page.evaluate(() => window.datasetWidget.destroy());
  expect(pageErrors).toEqual([]);
  expect(failedRequests).toEqual([]);
});

test('built UMD bundles all runtime dependencies without external requests', async ({ page }) => {
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));
  await loadUmd(page);
  const samples = await page.evaluate(async () => {
    const widget = window.msnwidget.msnWidget(document.querySelector('#host'), {
      vcf: [
        '##fileformat=VCFv4.2',
        '##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">',
        '#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\ta\tb',
        '1\t1\t.\tA\tT\t.\tPASS\t.\tGT\t0/0\t0/1',
      ].join('\n'),
    });
    await widget.ready;
    const samples = widget.getState().stats.samples;
    widget.destroy();
    return samples;
  });
  expect(samples).toBe(2);
  expect(requests).toEqual([]);
});
