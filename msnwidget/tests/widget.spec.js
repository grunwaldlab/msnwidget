import { test, expect } from '@playwright/test';
import { gzipSync, strToU8, zipSync } from 'fflate';
import { readFile } from 'node:fs/promises';

const readStats = page => page.evaluate(() => window.networkWidget.getState().stats);

test('empty widgets reveal controls as data and metadata become available', async ({ page }) => {
  await page.evaluate(async () => {
    const { msnWidget } = await import('/src/index.js');
    const host = document.createElement('div');
    host.id = 'empty-state-widget';
    document.body.append(host);
    window.emptyStateWidget = msnWidget(host);
  });
  const widget = page.locator('#empty-state-widget');
  await expect(widget.locator('.msnw-empty')).toBeHidden();
  await expect(widget.locator('.msnw-floating')).toBeHidden();
  await expect(widget.locator('[data-tab="data"]')).toBeEnabled();
  await expect(widget.locator('[data-tab="controls"]')).toBeDisabled();
  await expect(widget.locator('[data-tab="network"]')).toBeDisabled();
  await expect(widget.locator('[data-tab="advanced"]')).toBeDisabled();
  await expect(widget.locator('[data-action="refresh-layout"]')).toBeDisabled();
  await expect(widget.locator('[data-tab="export"]')).toBeDisabled();
  await expect(widget.locator('[data-panel="data"] label:visible')).toHaveCount(2);
  await expect(widget.locator('[data-control="dataset"]')).toBeDisabled();
  await expect(widget.locator('[data-control="dataset"]')).toHaveValue('');
  await expect(widget.locator('[data-control="dataset"] option')).toHaveText('No dataset');

  await page.evaluate(async () => {
    await window.emptyStateWidget.load({ fasta: '>a\nACGT\n>b\nACGA' });
  });
  await expect(widget.locator('[data-tab="controls"]')).toBeEnabled();
  await expect(widget.locator('[data-tab="advanced"]')).toBeEnabled();
  await expect(widget.locator('[data-action="refresh-layout"]')).toBeEnabled();
  await expect(widget.locator('[data-control="dataset"]')).toBeVisible();
  await expect(widget.locator('[data-control="metadata-table"]')).toBeVisible();
  await expect(widget.locator('[data-control="metadata"]')).toBeVisible();
  await expect(widget.locator('[data-control="metadata-id-column"]').locator('..')).toBeHidden();
  await expect(widget.locator('.msnw-floating')).toBeVisible();

  await widget.locator('[data-control="metadata"]').setInputFiles({
    name: 'metadata.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('sample_id,population\na,North\nb,South'),
  });
  await expect(widget.locator('[data-control="metadata-id-column"]').locator('..')).toBeVisible();
  await expect(widget.locator('[data-control="metadata-id-column"]')).toBeEnabled();
});

test('measure metadata and edge-label presentation are independent controls', async ({ page }) => {
  const labels = page.locator('[data-panel="labels"]');
  await expect(labels.locator('[data-control="measure-title"]')).toHaveValue('Base difference');
  await expect(labels.locator('[data-control="measure-title"] option')).toContainText(['Custom']);
  await expect(labels.locator('[data-control="measure-title-custom"]').locator('..')).toBeHidden();

  await page.locator('[data-tab="labels"]').click();
  const edgeDisplay = labels.locator('[data-control="edge-display"]');
  await expect(edgeDisplay).toHaveValue('difference-sites');
  await expect(edgeDisplay.locator('option')).toHaveText(['Similarity', 'Dissimilarity', 'Difference sites', 'Mutation']);
  await expect(page.locator('.msnw-legends svg[aria-label="Edge dissimilarity: Base difference (bases)"]')).toHaveCount(1);

  await edgeDisplay.selectOption('dissimilarity', { force: true });
  await expect(page.locator('.msnw-legends svg[aria-label="Edge dissimilarity: Proportion distance (proportion)"]')).toHaveCount(1);
  await edgeDisplay.selectOption('mutation', { force: true });
  await expect(page.locator('.msnw-legends svg[aria-label="Mutation differences shown as hash marks"]')).toHaveCount(1);
  await expect(page.locator('.msnw-edge-hashes line').first()).toBeVisible();

  await labels.locator('[data-control="measure-title"]').selectOption('Custom');
  await expect(labels.locator('[data-control="measure-title-custom"]').locator('..')).toBeVisible();
  await labels.locator('[data-control="measure-title-custom"]').fill('Pairwise difference');
  await labels.locator('[data-control="measure-title-custom"]').dispatchEvent('change');
  await expect(page.locator('.msnw-legends svg[aria-label="Mutation differences shown as hash marks"]')).toHaveCount(1);
  await expect(edgeDisplay).toHaveValue('mutation');
});

test('floating controls and legends can collapse and expand', async ({ page }) => {
  const floating = page.locator('.msnw-floating');
  const legends = page.locator('.msnw-legends');
  const floatingToggle = floating.locator('[data-action="toggle-floating"]');
  const legendToggle = legends.locator('[data-action="toggle-legends"]');

  await floatingToggle.click();
  await expect(floating).toHaveClass(/is-collapsed/);
  await floatingToggle.click();
  await expect(floating).not.toHaveClass(/is-collapsed/);

  await legendToggle.click();
  await expect(legends).toHaveClass(/is-collapsed/);
  await legendToggle.click();
  await expect(legends).not.toHaveClass(/is-collapsed/);
});

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => window.networkWidget.ready);
  await expect(page.locator('h1, .msnw-header')).toHaveCount(0);
  await expect(page.locator('.msnw-stats')).toHaveCount(0);
});

test('synchronous startup, view controls, selection, popup, hide, and restore', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const initialStats = await readStats(page);
  expect(initialStats.samples).toBe(60);
  expect(initialStats.genotypes).toBe(24);
  await expect(page.locator('[data-action="contract-all"]')).toHaveAttribute('aria-pressed', 'true');
  const initialClusters = await page.evaluate(() => window.networkWidget.getState().clusters);
  expect(initialClusters).toBe(24);
  await expect(page.locator('.msnw-canvas g[role="button"]')).toHaveCount(initialClusters);
  await page.locator('[data-action="expand-all"]').click();
  await expect(page.locator('.msnw-canvas g[role="button"]')).toHaveCount(60);
  await page.locator('[data-action="contract-all"]').click();
  expect(await page.locator('.msnw-canvas g[role="button"]').count()).toBe(initialClusters);
  await page.locator('[data-action="expand-all"]').click();
  const node = page.locator('.msnw-canvas g[role="button"]').first();
  await node.focus(); await node.press('Space');
  await expect(page.locator('[data-action="hide"]')).toBeVisible();
  await node.press('Enter');
  await expect(page.locator('.msnw-popup')).toBeVisible();
  await expect(page.locator('.msnw-popup')).toContainText('Sample records');
  await expect(page.locator('[data-action="hide"]')).toBeHidden();
  await page.locator('[data-action="close"]').click();
  await node.press('Space'); await node.press('Space');
  await page.locator('[data-action="hide"]').click();
  await expect(page.locator('.msnw-canvas g[role="button"]')).toHaveCount(59);
  const state = await page.evaluate(() => ({ order: window.networkWidget.getGraph().order, ...window.networkWidget.getState() }));
  expect(state.order).toBe(24); expect(state.hidden).toHaveLength(1);
  await page.locator('[data-action="unhide"]').click();
  await expect(page.locator('.msnw-canvas g[role="button"]')).toHaveCount(60);
  expect(errors).toEqual([]);
});

test('distance cutoffs recompute clusters and metadata uploads are text-safe', async ({ page }) => {
  await page.evaluate(() => window.networkWidget.setDistanceCutoff(0));
  await expect.poll(async () => page.evaluate(() => window.networkWidget.getState().clusters)).toBe(24);
  await page.evaluate(() => window.networkWidget.setDistanceCutoff(0.1));
  await page.locator('[data-action="contract-all"]').click();
  await expect(page.locator('.msnw-canvas g[role="button"]')).not.toHaveCount(0);
  await page.locator('[data-control="metadata"]').setInputFiles({ name: 'metadata.csv', mimeType: 'text/csv', buffer: Buffer.from('sample_id,population,value\nS001,<img src=x onerror=alert(1)>,3') });
  const node = page.locator('.msnw-canvas g[role="button"]').first();
  await node.focus(); await node.press('Enter');
  await expect(page.locator('.msnw-popup')).toContainText('<img src=x onerror=alert(1)>');
  await expect(page.locator('.msnw-popup img')).toHaveCount(0);
});

test('VCF sample popups report the number of variant sites', async ({ page }) => {
  const vcf = '##fileformat=VCFv4.2\n##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\ta\tb\n1\t1\t.\tA\tT\t.\tPASS\t.\tGT\t0/1\t1/1\n1\t2\t.\tC\tG\t.\tPASS\t.\tGT\t0/0\t0/1';
  await page.evaluate(async value => {
    await window.networkWidget.load({ vcf: value });
    window.networkWidget.setView('full');
  }, vcf);
  await page.locator('.msnw-canvas g[role="button"]').first().press('Enter');
  await expect(page.locator('.msnw-popup')).toContainText('Variant sites: 2');
});

test('initial edge labels omit transforms until node coordinates are available', async ({ page }) => {
  const invalidTransforms = [];
  page.on('console', message => {
    if (message.type() === 'error' && message.text().includes('translate(NaN,NaN)')) {
      invalidTransforms.push(message.text());
    }
  });
  await page.evaluate(async () => {
    const { msnWidget } = await import('/src/index.js');
    const host = document.createElement('div');
    host.id = 'initial-position-widget';
    host.style.cssText = 'width:800px;height:600px';
    document.body.append(host);
    const vcf = '##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\ta\tb\tc\n1\t1\t.\tA\tT\t.\tPASS\t.\tGT\t0/0\t0/1\t1/1';
    window.initialPositionWidget = msnWidget(host, { vcf });
    await window.initialPositionWidget.ready;
  });
  expect(invalidTransforms).toEqual([]);
});

test('settings hamburger and zoom slider are accessible and synchronized', async ({ page }) => {
  const toolbar = page.locator('.msnw-tabs');
  const subbar = page.locator('.msnw-settings');
  const collapsible = page.locator('.msnw-collapsible-panel');
  const toggle = page.locator('.msnw-menu-toggle');
  const structure = await page.locator('.msnw-toolbar').evaluate(element => [...element.children].map(child => child.className));
  expect(structure).toEqual(['msnw-toggle-container', 'msnw-collapsible-panel']);
  expect(await collapsible.evaluate(element => [...element.children].map(child => child.className))).toEqual(['msnw-tabs', 'msnw-settings']);
  await expect(toggle.locator('.msnw-toggle-arrow')).toHaveCount(1);
  await expect(toggle.locator('.msnw-hamburger-icon')).toHaveCount(1);
  await expect(toggle).toHaveAttribute('aria-label', 'Toggle control panel');
  await expect(toolbar).toBeVisible();
  await expect(subbar).toBeVisible();
  await page.locator('[data-tab="data"]').click();
  await expect(subbar).toBeHidden();
  await expect(page.locator('[data-tab="data"]')).toHaveAttribute('aria-expanded', 'false');
  await page.locator('[data-tab="data"]').click();
  await expect(subbar).toBeVisible();
  await toggle.click();
  await expect(collapsible).toHaveClass(/msnw-panel-collapsed/);
  await expect(collapsible).toHaveCSS('max-height', '0px');
  await expect(toggle).toBeVisible();
  expect(await page.locator('.msnw-toolbar').evaluate(element => element.getBoundingClientRect().height)).toBe(0);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toHaveClass(/collapsed/);
  await expect(page.locator('[data-tab="data"]')).toHaveAttribute('aria-expanded', 'true');
  await toggle.click();
  await expect(collapsible).not.toHaveClass(/msnw-panel-collapsed/);
  await expect(collapsible).toHaveCSS('max-height', '1000px');
  await expect(toolbar).toBeVisible();
  await expect(toggle).not.toHaveClass(/collapsed/);
  await expect(subbar).toBeVisible();
  await expect(page.locator('[data-tab="data"]')).toHaveAttribute('aria-expanded', 'true');
  await page.locator('[data-tab="controls"]').click();
  await expect(page.locator('[data-panel="controls"]')).toBeVisible();
  await page.locator('[data-tab="controls"]').click();
  await expect(subbar).toBeHidden();
  await page.locator('[data-tab="controls"]').click();
  await expect(subbar).toBeVisible();
  await page.locator('[data-control="auto"]').uncheck();
  const zoomSlider = page.locator('[data-control="zoom"]');
  await expect(zoomSlider).toHaveAttribute('min', '0.05');
  await zoomSlider.evaluate(element => { element.value = '0.05'; element.dispatchEvent(new Event('input', { bubbles: true })); });
  await expect(page.locator('[data-value="zoom"]')).toHaveText('0.05×');
  expect(await page.locator('.msnw-canvas').evaluate(element => element.__zoom.k)).toBeCloseTo(0.05);
  await zoomSlider.evaluate(element => { element.value = '0.5'; element.dispatchEvent(new Event('input', { bubbles: true })); });
  await expect(page.locator('[data-value="zoom"]')).toHaveText('0.50×');
  const cutoff = page.locator('[data-control="distance-cutoff"]');
  expect(Number(await cutoff.getAttribute('min'))).toBeGreaterThanOrEqual(0);
  expect(Number(await cutoff.getAttribute('max'))).toBeGreaterThan(Number(await cutoff.getAttribute('min')));
});

test('switching toolbar tabs does not restart the settled force layout', async ({ page }) => {
  await page.waitForTimeout(5500);
  const readPositions = () => page.locator('.msnw-node').evaluateAll(nodes => nodes.map(node => node.getAttribute('transform')));
  const before = await readPositions();
  await page.locator('[data-tab="controls"]').click();
  await page.locator('[data-tab="network"]').click();
  await page.locator('[data-tab="advanced"]').click();
  await page.waitForTimeout(120);
  expect(await readPositions()).toEqual(before);
});

test('advanced repulsion controls are saved per dataset and update the active layout', async ({ page }) => {
  await page.evaluate(async () => {
    const { msnWidget } = await import('/src/index.js');
    const host = document.createElement('div');
    host.id = 'repulsion-widget';
    host.style.cssText = 'width:800px;height:600px';
    document.body.append(host);
    window.repulsionWidget = msnWidget(host, [
      {
        name: 'Dataset A',
        fasta: '>a1\nAAAAAAAA\n>a2\nAAAAAAAT\n>a3\nAAAAAATT\n>a4\nAAAAATTT',
        metadata: [
          { id: 'a1', group: 'north' }, { id: 'a2', group: 'north' },
          { id: 'a3', group: 'south' }, { id: 'a4', group: 'south' },
        ],
      },
      {
        name: 'Dataset B',
        fasta: '>b1\nCCCCCCCC\n>b2\nCCCCCCCT\n>b3\nCCCCCTTT',
      },
    ]);
    await window.repulsionWidget.ready;
  });
  const widget = page.locator('#repulsion-widget');
  const advanced = widget.locator('[data-tab="advanced"]');
  await advanced.click();
  const strength = widget.locator('[data-control="repulsion-strength"]');
  const range = widget.locator('[data-control="repulsion-distance"]');
  await expect(strength).toHaveValue('180');
  await expect(widget.locator('[data-value="repulsion-strength"]')).toHaveText('180');
  await expect(range).toHaveValue('1025');
  await expect(range).toHaveAttribute('aria-valuetext', 'Unlimited');
  await expect(widget.locator('[data-value="repulsion-distance"]')).toHaveText('Unlimited');
  const advancedRow = await widget.evaluate(root => {
    const strengthLabel = root.querySelector('[data-control="repulsion-strength"]').closest('label');
    const rangeLabel = root.querySelector('[data-control="repulsion-distance"]').closest('label');
    const strength = strengthLabel.querySelector('input').getBoundingClientRect();
    const strengthValue = strengthLabel.querySelector('output').getBoundingClientRect();
    const range = rangeLabel.querySelector('input').getBoundingClientRect();
    const rangeValue = rangeLabel.querySelector('output').getBoundingClientRect();
    return {
      strengthTop: strengthLabel.getBoundingClientRect().top,
      rangeTop: rangeLabel.getBoundingClientRect().top,
      refreshTop: root.querySelector('[data-action="refresh-layout"]').getBoundingClientRect().top,
      strengthInline: Math.abs((strength.top + strength.height / 2) - (strengthValue.top + strengthValue.height / 2)) < 2,
      rangeInline: Math.abs((range.top + range.height / 2) - (rangeValue.top + rangeValue.height / 2)) < 2,
      strengthLabel: strengthLabel.childNodes[0].textContent.trim(),
      rangeLabel: rangeLabel.childNodes[0].textContent.trim(),
    };
  });
  expect(Math.abs(advancedRow.strengthTop - advancedRow.rangeTop)).toBeLessThan(2);
  expect(Math.abs(advancedRow.strengthTop - advancedRow.refreshTop)).toBeLessThan(2);
  expect(advancedRow.strengthInline).toBe(true);
  expect(advancedRow.rangeInline).toBe(true);
  expect(advancedRow.strengthLabel).toBe('Repulsion');
  expect(advancedRow.rangeLabel).toBe('Max range');

  await page.waitForTimeout(5500);
  const initialPositions = await widget.locator('.msnw-node').evaluateAll(nodes => nodes.map(node => node.getAttribute('transform')));
  await strength.evaluate(input => {
    input.value = '400';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(widget.locator('[data-value="repulsion-strength"]')).toHaveText('400');
  await range.focus();
  await range.press('ArrowLeft');
  await expect(range).toHaveValue('1000');
  await expect(widget.locator('[data-value="repulsion-distance"]')).toHaveText('1000');
  await expect(range).toHaveAttribute('aria-valuetext', '1000 layout units');
  await range.evaluate(input => {
    input.value = input.max;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(widget.locator('[data-value="repulsion-distance"]')).toHaveText('Unlimited');
  await range.evaluate(input => {
    input.value = '500';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(widget.locator('[data-value="repulsion-distance"]')).toHaveText('500');
  await expect(range).toHaveValue('500');
  await expect(widget.locator('[data-value="repulsion-distance"]')).toHaveText('500');
  await expect.poll(async () => {
    const positions = await widget.locator('.msnw-node').evaluateAll(nodes => nodes.map(node => node.getAttribute('transform')));
    return positions.some((position, index) => position !== initialPositions[index]);
  }, { timeout: 5000 }).toBe(true);

  await widget.locator('[data-tab="data"]').click();
  await widget.locator('[data-control="dataset"]').selectOption('1');
  await expect(widget.locator('[data-control="repulsion-strength"]')).toHaveValue('180');
  await expect(widget.locator('[data-control="repulsion-distance"]')).toHaveValue('1025');
  await expect(widget.locator('[data-value="repulsion-distance"]')).toHaveText('Unlimited');
  await widget.locator('[data-tab="advanced"]').click();
  await widget.locator('[data-control="repulsion-strength"]').evaluate(input => {
    input.value = '100';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await widget.locator('[data-control="repulsion-distance"]').evaluate(input => {
    input.value = '200';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

  await widget.locator('[data-tab="data"]').click();
  await widget.locator('[data-control="dataset"]').selectOption('0');
  await expect(widget.locator('[data-control="repulsion-strength"]')).toHaveValue('400');
  await expect(widget.locator('[data-control="repulsion-distance"]')).toHaveValue('500');
  await expect(widget.locator('[data-value="repulsion-distance"]')).toHaveText('500');
  await page.evaluate(() => window.repulsionWidget.setGroup('group', 'north'));
  await expect.poll(() => page.evaluate(() => window.repulsionWidget.getState().group)).toBe('north');
  await widget.locator('[data-tab="advanced"]').click();
  await expect(widget.locator('[data-control="repulsion-strength"]')).toHaveValue('400');
  await expect(widget.locator('[data-value="repulsion-distance"]')).toHaveText('500');
  await widget.locator('[data-tab="data"]').click();
  await widget.locator('[data-control="dataset"]').selectOption('1');
  await expect(widget.locator('[data-control="repulsion-strength"]')).toHaveValue('100');
  await expect(widget.locator('[data-control="repulsion-distance"]')).toHaveValue('200');
  await expect(widget.locator('[data-value="repulsion-distance"]')).toHaveText('200');
  await page.evaluate(() => window.repulsionWidget.setView('full'));
  await expect.poll(() => page.evaluate(() => window.repulsionWidget.getState().view)).toBe('full');
  await expect(widget.locator('[data-control="repulsion-strength"]')).toHaveValue('100');
  await expect(widget.locator('[data-value="repulsion-distance"]')).toHaveText('200');

  const failedLoad = await page.evaluate(async () => {
    const widget = window.repulsionWidget;
    const graphSignature = () => {
      const graph = widget.getGraph();
      return {
        nodes: graph.nodes().sort(),
        edges: graph.edges().map((edge) => {
          const [source, target] = graph.extremities(edge);
          return [source, target, graph.getEdgeAttribute(edge, 'weight')];
        }).sort((a, b) => `${a[0]}:${a[1]}`.localeCompare(`${b[0]}:${b[1]}`)),
      };
    };
    const beforeGraph = graphSignature();
    let error = null;
    try {
      await widget.load({ name: 'Invalid', fasta: '>bad\nAAAA\n>short\nAAA' });
    } catch (caught) {
      error = caught.message;
    }
    return {
      error,
      beforeGraph,
      afterGraph: graphSignature(),
      state: widget.getState(),
      strength: document.querySelector('#repulsion-widget [data-control="repulsion-strength"]').value,
      distance: document.querySelector('#repulsion-widget [data-control="repulsion-distance"]').value,
      range: document.querySelector('#repulsion-widget [data-value="repulsion-distance"]').textContent,
    };
  });
  expect(failedLoad.error).toMatch(/equally sized/);
  expect(failedLoad.afterGraph).toEqual(failedLoad.beforeGraph);
  expect(failedLoad.state.view).toBe('full');
  expect(failedLoad.strength).toBe('100');
  expect(failedLoad.distance).toBe('200');
  expect(failedLoad.range).toBe('200');

  const secondWidget = await page.evaluate(async () => {
    const { msnWidget } = await import('/src/index.js');
    const host = document.createElement('div');
    host.style.cssText = 'width:400px;height:300px';
    document.body.append(host);
    window.independentRepulsionWidget = msnWidget(host, { fasta: '>x\nGGGG\n>y\nGGGT' });
    await window.independentRepulsionWidget.ready;
    return host.querySelector('[data-control="repulsion-strength"]').value;
  });
  expect(secondWidget).toBe('180');
  await page.evaluate(() => {
    window.independentRepulsionWidget.destroy();
    window.repulsionWidget.destroy();
  });
});

test('rightmost repulsion range uses unlimited long-range forces', async ({ page }) => {
  await page.evaluate(async () => {
    const { msnWidget } = await import('/src/index.js');
    const host = document.createElement('div');
    host.id = 'unlimited-range-widget';
    host.style.cssText = 'width:1000px;height:700px';
    document.body.append(host);
    window.unlimitedRangeWidget = msnWidget(host, {
      name: 'Disconnected fixture',
      datasets: [
        { name: 'Left', fasta: '>l1\nAAAAAAAA\n>l2\nAAAAAAAT\n>l3\nAAAAATTT\n>l4\nAAAATTTT\n>l5\nAATTTTTT' },
        { name: 'Right', fasta: '>r1\nCCCCCCCC\n>r2\nCCCCCCCT\n>r3\nCCCCCTTT\n>r4\nCCCTTTTT\n>r5\nCCTTTTTT' },
      ],
    });
    await window.unlimitedRangeWidget.ready;
    window.unlimitedRangeWidget.setView('full');
  });
  const widget = page.locator('#unlimited-range-widget');
  await widget.locator('[data-tab="advanced"]').click();
  await widget.locator('[data-control="repulsion-strength"]').evaluate(input => {
    input.value = '250';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const range = widget.locator('[data-control="repulsion-distance"]');
  const readComponentClearance = () => page.evaluate(() => {
    const graph = window.unlimitedRangeWidget.getGraph();
    const root = document.querySelector('#unlimited-range-widget');
    const pointById = new Map([...root.querySelectorAll('.msnw-node')].map(node => {
      const id = node.getAttribute('aria-label').replace(/^Sample /, '').replace(/, \d+ samples?$/, '');
      const match = node.getAttribute('transform').match(/translate\(([-\d.e]+),([-\d.e]+)\)/);
      return [id, { x: Number(match[1]), y: Number(match[2]) }];
    }));
    const components = [];
    const visited = new Set();
    for (const id of graph.nodes()) {
      if (visited.has(id)) continue;
      const component = [], stack = [id];
      visited.add(id);
      while (stack.length) {
        const current = stack.pop();
        component.push(current);
        graph.forEachNeighbor(current, neighbor => {
          if (!visited.has(neighbor)) {
            visited.add(neighbor);
            stack.push(neighbor);
          }
        });
      }
      components.push(component);
    }
    let clearance = Infinity;
    for (let i = 0; i < components.length; i++) {
      for (let j = i + 1; j < components.length; j++) {
        for (const left of components[i]) for (const right of components[j]) {
          const a = pointById.get(left), b = pointById.get(right);
          if (a && b) clearance = Math.min(clearance, Math.hypot(a.x - b.x, a.y - b.y));
        }
      }
    }
    return clearance;
  });

  await range.evaluate(input => {
    input.value = input.min;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(5500);
  const finiteClearance = await readComponentClearance();
  await range.evaluate(input => {
    input.value = input.max;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(widget.locator('[data-value="repulsion-distance"]')).toHaveText('Unlimited');
  await page.waitForTimeout(5500);
  const unlimitedClearance = await readComponentClearance();
  expect(unlimitedClearance).toBeGreaterThan(finiteClearance + 20);
  await page.evaluate(() => window.unlimitedRangeWidget.destroy());
});

test('refresh layout creates a new arrangement without changing network or view state', async ({ page }) => {
  await page.evaluate(async () => {
    const { msnWidget } = await import('/src/index.js');
    const host = document.createElement('div');
    host.id = 'refresh-layout-widget';
    host.style.cssText = 'width:900px;height:650px';
    document.body.append(host);
    window.refreshLayoutWidget = msnWidget(host, {
      name: 'Refresh fixture',
      fasta: [
        '>r1', 'AAAAAAAA',
        '>r2', 'AAAAAAAT',
        '>r3', 'AAAAATTT',
        '>r4', 'AAAATTTT',
        '>r5', 'AATTTTTT',
        '>r6', 'ATTTTTTT',
        '>r7', 'TTTTTTTT',
      ].join('\n'),
      metadata: [
        { id: 'r1', region: 'north' }, { id: 'r2', region: 'north' },
        { id: 'r3', region: 'north' }, { id: 'r4', region: 'north' },
        { id: 'r5', region: 'south' }, { id: 'r6', region: 'south' },
        { id: 'r7', region: 'south' },
      ],
    });
    await window.refreshLayoutWidget.ready;
    window.refreshLayoutWidget.setView('full');
  });

  const widget = page.locator('#refresh-layout-widget');
  await widget.locator('[data-tab="advanced"]').click();
  const strength = widget.locator('[data-control="repulsion-strength"]');
  const range = widget.locator('[data-control="repulsion-distance"]');
  await strength.evaluate(input => {
    input.value = '260';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await range.evaluate(input => {
    input.value = '400';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(5500);
  await widget.locator('.msnw-node').first().click();
  const before = await page.evaluate(() => {
    const root = document.querySelector('#refresh-layout-widget');
    const widget = window.refreshLayoutWidget;
    const graph = widget.getGraph();
    return {
      positions: Object.fromEntries([...root.querySelectorAll('.msnw-node')].map(node => [
        node.getAttribute('aria-label'),
        node.getAttribute('transform'),
      ])),
      nodes: graph.nodes().sort(),
      edges: graph.edges().map(edge => {
        const [source, target] = graph.extremities(edge);
        return [source, target, graph.getEdgeAttribute(edge, 'weight')];
      }).sort((a, b) => `${a[0]}:${a[1]}`.localeCompare(`${b[0]}:${b[1]}`)),
      state: widget.getState(),
      strength: root.querySelector('[data-control="repulsion-strength"]').value,
      range: root.querySelector('[data-control="repulsion-distance"]').value,
      rangeLabel: root.querySelector('[data-value="repulsion-distance"]').textContent,
    };
  });
  expect(before.state.view).toBe('full');
  expect(before.state.selected.length).toBeGreaterThan(0);
  await expect(widget.locator('[data-action="refresh-layout"]')).toBeEnabled();

  const readPositions = () => widget.locator('.msnw-node').evaluateAll(nodes =>
    Object.fromEntries(nodes.map(node => [node.getAttribute('aria-label'), node.getAttribute('transform')]))
  );
  await widget.locator('[data-action="refresh-layout"]').click();
  const afterFirstRefresh = await readPositions();
  expect(afterFirstRefresh).not.toEqual(before.positions);
  const graphAfterFirst = await page.evaluate(() => {
    const graph = window.refreshLayoutWidget.getGraph();
    return {
      nodes: graph.nodes().sort(),
      edges: graph.edges().map(edge => {
        const [source, target] = graph.extremities(edge);
        return [source, target, graph.getEdgeAttribute(edge, 'weight')];
      }).sort((a, b) => `${a[0]}:${a[1]}`.localeCompare(`${b[0]}:${b[1]}`)),
      state: window.refreshLayoutWidget.getState(),
    };
  });
  expect(graphAfterFirst.nodes).toEqual(before.nodes);
  expect(graphAfterFirst.edges).toEqual(before.edges);
  expect(graphAfterFirst.state.view).toBe(before.state.view);
  expect(graphAfterFirst.state.selected).toEqual(before.state.selected);
  await expect(strength).toHaveValue(before.strength);
  await expect(range).toHaveValue(before.range);
  await expect(widget.locator('[data-value="repulsion-distance"]')).toHaveText(before.rangeLabel);

  // Refresh again while the first fresh simulation is still running.
  await widget.locator('[data-action="refresh-layout"]').click();
  const afterSecondRefresh = await readPositions();
  expect(afterSecondRefresh).not.toEqual(afterFirstRefresh);
  await page.waitForTimeout(750);
  const settledAfterSecondRefresh = await readPositions();
  await page.evaluate(() => window.refreshLayoutWidget.setView('collapsed'));
  await page.waitForTimeout(700);
  await page.evaluate(() => window.refreshLayoutWidget.setView('full'));
  await page.waitForTimeout(700);
  expect(await readPositions()).not.toEqual(before.positions);
  expect(await page.evaluate(() => window.refreshLayoutWidget.getState().selected)).toEqual(before.state.selected);
  expect(await page.evaluate(() => window.refreshLayoutWidget.getState().view)).toBe('full');
  await expect(strength).toHaveValue('260');
  await expect(range).toHaveValue('400');
  expect(Object.keys(settledAfterSecondRefresh)).toHaveLength(before.nodes.length);
  await page.evaluate(() => window.refreshLayoutWidget.destroy());
});

test('refresh layout safely handles a single-node network', async ({ page }) => {
  await page.evaluate(async () => {
    const { msnWidget } = await import('/src/index.js');
    const host = document.createElement('div');
    host.id = 'single-node-refresh-widget';
    host.style.cssText = 'width:700px;height:500px';
    document.body.append(host);
    window.singleNodeRefreshWidget = msnWidget(host, { fasta: '>only\nACGT' });
    await window.singleNodeRefreshWidget.ready;
  });
  const widget = page.locator('#single-node-refresh-widget');
  await widget.locator('[data-tab="advanced"]').click();
  await expect(widget.locator('.msnw-node')).toHaveCount(1);
  await expect(widget.locator('[data-action="refresh-layout"]')).toBeEnabled();
  await widget.locator('[data-action="refresh-layout"]').click();
  await widget.locator('[data-action="refresh-layout"]').click();
  await expect(widget.locator('.msnw-node')).toHaveCount(1);
  expect(await page.evaluate(() => window.singleNodeRefreshWidget.getGraph().order)).toBe(1);
  expect(await page.evaluate(() => window.singleNodeRefreshWidget.getState().stats.samples)).toBe(1);
  await page.evaluate(() => window.singleNodeRefreshWidget.destroy());
});

test('edge legend presents selected difference-proportion values and normalized branch styling', async ({ page }) => {
  await page.locator('[data-tab="labels"]').click();
  await page.locator('[data-control="edge-display"]').selectOption('dissimilarity');
  const legend = page.locator('.msnw-legends svg[aria-label="Edge dissimilarity: Proportion distance (proportion)"]');
  await expect(legend).toHaveCount(1);
  const [minimum, maximum] = await page.evaluate(() => {
    const graph = window.networkWidget.getGraph();
    const weights = graph.edges().map(edge => graph.getEdgeAttribute(edge, 'weight'));
    return [Math.min(...weights), Math.max(...weights)];
  });
  const values = await legend.evaluate(svg => [...svg.querySelectorAll('text')].slice(-2).map(item => item.textContent));
  expect(values).toEqual([String(Number(minimum.toPrecision(3))), String(Number(maximum.toPrecision(3)))]);
  await expect(legend.locator('text').first()).toContainText('(proportion)');
  const lines = await legend.evaluate(svg => [...svg.querySelectorAll('line')].map(line => ({
    stroke: line.getAttribute('stroke'), width: Number(line.getAttribute('stroke-width')),
  })));
  expect(lines[0].width).toBe(4);
  expect(lines.at(-1).width).toBe(1);
  expect(lines[0].stroke).not.toBe(lines.at(-1).stroke);
});

test('edge labels display selected difference proportions at line midpoints', async ({ page }) => {
  await page.locator('[data-tab="labels"]').click();
  await page.locator('[data-control="edge-display"]').selectOption('dissimilarity');
  const edges = await page.evaluate(() => {
    const graph = window.networkWidget.getGraph();
    return graph.edges().map(edge => graph.getEdgeAttribute(edge, 'weight'));
  });
  const labels = await page.locator('.msnw-edge-label').allTextContents();
  expect(labels).toEqual(edges.map(value => String(Number(value.toPrecision(3)))));
  await expect(page.locator('.msnw-edge-label')).toHaveCount(edges.length);
  const labelStyle = await page.locator('.msnw-edge-label').first().evaluate(element => ({
    fontSize: getComputedStyle(element).fontSize,
    pointerEvents: getComputedStyle(element).pointerEvents,
    ariaHidden: element.getAttribute('aria-hidden'),
  }));
  expect(labelStyle).toEqual({ fontSize: '8px', pointerEvents: 'none', ariaHidden: 'true' });
});

test('FASTA and VCF share true count and proportion measure controls', async ({ page }) => {
  await page.evaluate(async () => {
    const { msnWidget } = await import('/src/index.js');
    const host = document.createElement('div');
    host.id = 'sequence-measure-widget';
    document.body.append(host);
    const fasta = '>s0\nCNNANACC\n>s1\nNCANCNCN\n>s2\nAAANNNNN\n>s3\nAACNNCNA';
    window.sequenceMeasureWidget = msnWidget(host, { fasta });
    await window.sequenceMeasureWidget.ready;
  });
  const widget = page.locator('#sequence-measure-widget');
  await expect(widget.locator('[data-control="edge-display"]')).toHaveValue('difference-sites');
  await widget.locator('[data-tab="labels"]').click();
  await expect(widget.locator('[data-control="measure-title"]')).toBeVisible();
  await expect(widget.locator('fieldset')).toHaveCount(0);
  await expect(widget.getByText(/Count compares differing called bases/)).toHaveCount(0);
  await widget.locator('[data-control="edge-display"]').selectOption('dissimilarity');
  await expect.poll(() => page.evaluate(() => window.sequenceMeasureWidget.getState().stats.measure.mode)).toBe('proportion');
  await expect(widget.locator('[data-control="distance-cutoff"]')).toHaveAttribute('min', '0');
  await expect(widget.locator('[data-control="distance-cutoff"]')).toHaveAttribute('max', '1');
  await expect(widget.locator('[data-control="distance-cutoff"]')).toHaveAttribute('step', '0.001');
  const proportionEdges = await page.evaluate(() => {
    const graph = window.sequenceMeasureWidget.getGraph();
    return graph.edges().map(edge => {
      const [a, b] = graph.extremities(edge);
      return [a, b].sort().join('-');
    }).sort();
  });
  await widget.locator('[data-control="edge-display"]').selectOption('mutation');
  await expect.poll(() => page.evaluate(() => window.sequenceMeasureWidget.getState().stats.measure.mode)).toBe('count');
  await expect(widget.locator('[data-control="distance-cutoff"]')).toHaveAttribute('step', '1');
  const countState = await page.evaluate(() => {
    const widget = window.sequenceMeasureWidget;
    const graph = widget.getGraph();
    return {
      weights: graph.edges().map(edge => graph.getEdgeAttribute(edge, 'weight')),
      edges: graph.edges().map(edge => {
        const [a, b] = graph.extremities(edge);
        return [a, b].sort().join('-');
      }).sort(),
      distanceCutoff: widget.getState().distanceCutoff,
    };
  });
  expect(countState.weights.every(Number.isInteger)).toBe(true);
  expect(countState.distanceCutoff).toBe(0);
  expect(countState.edges).not.toEqual(proportionEdges);
  await expect(widget.locator('[data-value="distance-cutoff"]')).toContainText('bases');
  await page.evaluate(() => window.sequenceMeasureWidget.setDistanceCutoff(1));
  await expect.poll(() => page.evaluate(() => window.sequenceMeasureWidget.getState().distanceCutoff)).toBe(1);

  const vcf = '##fileformat=VCFv4.2\n##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\ta\tb\tc\n1\t1\t.\tA\tT\t.\tPASS\t.\tGT\t0/0\t1/1\t0/0\n1\t2\t.\tC\tG\t.\tPASS\t.\tGT\t0/1\t0/1\t./.\n1\t3\t.\tG\tA\t.\tPASS\t.\tGT\t0/0\t0/0\t1/1';
  await page.evaluate(async (text) => window.sequenceMeasureWidget.load({ vcf: text }), vcf);
  await expect.poll(() => page.evaluate(() => window.sequenceMeasureWidget.getState().stats.kind)).toBe('variants');
  await expect(widget.locator('[data-control="edge-display"] option')).toHaveText(['Similarity', 'Dissimilarity', 'Difference sites', 'Mutation']);
  await widget.locator('[data-control="edge-display"]').selectOption('difference-sites');
  await expect(widget.locator('[data-control="edge-display"]')).toHaveValue('difference-sites');
  await expect.poll(() => page.evaluate(() => window.sequenceMeasureWidget.getState().stats.measure.mode)).toBe('count');
  await expect(widget.locator('[data-control="measure-title"]')).toHaveValue('Genotype difference');
  await expect(widget.locator('[data-control="measure-title-custom"]')).toHaveValue('');
  const vcfState = await page.evaluate(() => {
    const widget = window.sequenceMeasureWidget;
    const graph = widget.getGraph();
    return {
      weights: graph.edges().map(edge => graph.getEdgeAttribute(edge, 'weight')),
      measure: widget.getState().stats.measure,
    };
  });
  expect(vcfState.weights.every(Number.isInteger)).toBe(true);
  expect(vcfState.measure.unit).toBe('genotype calls');
});

test('count-mode branch lengths stay bounded and decimal labels use three significant digits', async ({ page }) => {
  await page.evaluate(async () => {
    const { msnWidget } = await import('/src/index.js');
    const host = document.createElement('div');
    host.id = 'branch-scale-widget';
    document.body.append(host);
    window.branchScaleWidget = msnWidget(host, { fasta: '>a\nAAAAAAAA\n>b\nCCCCCCCC' }, {
      measure: { mode: 'count', title: 'Different bases', unit: 'bases' },
    });
    await window.branchScaleWidget.ready;
    window.branchScaleWidget.setDistanceCutoff(0.123456);
  });
  const widget = page.locator('#branch-scale-widget');
  await expect(widget.locator('[data-control="edge-display"]')).toHaveValue('difference-sites');
  await expect(widget.locator('[data-value="distance-cutoff"]')).toHaveText('0.123 bases');
  const line = widget.locator('.msnw-canvas line:has(> title)').first();
  await expect(line).toBeVisible();
  await expect.poll(async () => line.evaluate(element => {
    const x = Number(element.getAttribute('x2')) - Number(element.getAttribute('x1'));
    const y = Number(element.getAttribute('y2')) - Number(element.getAttribute('y1'));
    return Math.hypot(x, y);
  })).toBeLessThan(200);
  await page.evaluate(() => window.branchScaleWidget.setDistanceCutoff(0.000123456));
  await expect(widget.locator('[data-value="distance-cutoff"]')).toHaveText('0.000123 bases');
});

test('automatic mutation differences render as edge hash marks', async ({ page }) => {
  await page.locator('[data-tab="labels"]').click();
  await page.locator('[data-control="edge-display"]').selectOption('mutation');
  const edgeData = await page.locator('.msnw-canvas line').evaluateAll(lines => lines.filter(line => line.querySelector('title')).map(line => ({
    title: line.querySelector('title').textContent,
  })));
  const hashCount = await page.locator('.msnw-edge-hashes line').count();
  expect(hashCount).toBeLessThanOrEqual(edgeData.length * 10);
  expect((await page.locator('.msnw-edge-label').allTextContents()).some((label) => Number(label) > 10)).toBe(true);
  await expect(page.locator('.msnw-legends svg[aria-label="Mutation differences shown as hash marks"]')).toHaveCount(1);
});

test('samples-per-node legend scales with zoom and remains vertically stacked', async ({ page }) => {
  const sizeLegend = page.locator('.msnw-legends svg[aria-label="Node size: 1, 5, and 20 samples"]');
  await expect(sizeLegend).toHaveCount(1);
  await page.locator('[data-tab="labels"]').click();
  await page.locator('[data-control="edge-display"]').selectOption('dissimilarity');
  await page.locator('[data-tab="controls"]').click();
  await page.locator('[data-control="auto"]').uncheck();
  await page.locator('[data-control="zoom"]').evaluate(element => { element.value = '1'; element.dispatchEvent(new Event('input', { bubbles: true })); });

  const readSizeLegend = () => sizeLegend.evaluate(svg => {
    const circles = [...svg.querySelectorAll('circle')];
    const labels = [...svg.querySelectorAll('[data-frequency]')];
    const title = svg.querySelector('text');
    return {
      width: Number(svg.getAttribute('width')),
      height: Number(svg.getAttribute('height')),
      radii: circles.map(circle => Number(circle.getAttribute('r'))),
      centers: circles.map(circle => Number(circle.getAttribute('cx'))),
      labels: labels.map(label => ({ text: label.textContent, x: Number(label.getAttribute('x')), size: label.getAttribute('font-size') })),
      titleSize: title.getAttribute('font-size'),
    };
  });
  const initial = await readSizeLegend();
  const initialScale = await page.locator('.msnw-canvas').evaluate(element => element.__zoom.k);
  await page.locator('[data-control="zoom"]').evaluate(element => {
    element.value = '0.5';
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const zoomed = await readSizeLegend();
  zoomed.radii.forEach((radius, index) => expect(radius).toBeCloseTo(initial.radii[index] * 0.5 / initialScale));
  expect(zoomed.width).toBeGreaterThanOrEqual(190);
  expect(zoomed.width).toBeLessThanOrEqual(initial.width);
  expect(zoomed.height).toBeLessThanOrEqual(initial.height);
  expect(zoomed.titleSize).toBe(initial.titleSize);
  expect(zoomed.labels.map(label => label.text)).toEqual(initial.labels.map(label => label.text));
  expect(zoomed.labels.map(label => label.size)).toEqual(initial.labels.map(label => label.size));
  const gaps = legend => legend.centers.slice(1).map((center, index) => center - legend.centers[index] - legend.radii[index] - legend.radii[index + 1]);
  const [initialGap, initialSecondGap] = gaps(initial);
  const [zoomedGap, zoomedSecondGap] = gaps(zoomed);
  expect(initialGap).toBeCloseTo(initialSecondGap);
  expect(zoomedGap).toBeCloseTo(zoomedSecondGap);
  expect(zoomedGap).toBeGreaterThan(initialGap);
  expect(zoomed.centers[0] - zoomed.radii[0]).toBeGreaterThan(initial.centers[0] - initial.radii[0]);
  expect(zoomed.centers.at(-1) + zoomed.radii.at(-1)).toBeLessThan(initial.centers.at(-1) + initial.radii.at(-1));
  await page.locator('[data-control="zoom"]').evaluate(element => { element.value = '1.5'; element.dispatchEvent(new Event('input', { bubbles: true })); });
  const stackTransform = await page.locator('.msnw-legends').evaluate(element => getComputedStyle(element).transform);
  expect(stackTransform).toBe('none');
  const highZoom = await readSizeLegend();
  expect(highZoom.width).toBeGreaterThan(initial.width);
  expect(highZoom.height).toBeGreaterThan(initial.height);
  const stacked = await page.evaluate(() => {
    const size = document.querySelector('.msnw-legends svg[aria-label="Node size: 1, 5, and 20 samples"]').getBoundingClientRect();
    const edge = document.querySelector('.msnw-legends svg[aria-label="Edge dissimilarity: Proportion distance (proportion)"]').getBoundingClientRect();
    return edge.top >= size.bottom;
  });
  expect(stacked).toBe(true);
});

test('FASTA and distance matrix uploads; validation failure preserves prior graph', async ({ page }) => {
  const loggedErrors = [];
  page.on('console', message => { if (message.type() === 'error') loggedErrors.push(message.text()); });
  await page.locator('[data-control="input"]').setInputFiles({ name: 'small.fasta', mimeType: 'text/plain', buffer: Buffer.from('>a\nACGT\n>b\nTCGT\n>c\nTCGT') });
  await expect.poll(async () => (await readStats(page)).samples).toBe(3);
  await page.locator('[data-control="input"]').setInputFiles({ name: 'bad.fasta', mimeType: 'text/plain', buffer: Buffer.from('>a\nACGT\n>b\nT') });
  await expect(page.locator('.msnw-notice')).toBeEmpty();
  expect(loggedErrors.some(message => message.includes('equally sized'))).toBe(true);
  expect((await readStats(page)).samples).toBe(3);
  await page.locator('[data-control="input"]').setInputFiles({ name: 'distance.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ids: ['x', 'y'], matrix: [[0, 0.1], [0.1, 0]] })) });
  await expect.poll(async () => (await readStats(page)).samples).toBe(2);
  await expect(page.locator('[data-control="metric"]')).toHaveCount(0);
});

test('uploads gzip VCF and ZIP archives containing one VCF', async ({ page }) => {
  const vcf = '##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\ta\tb\n1\t1\t.\tA\tT\t.\tPASS\t.\tGT\t0/1\t1/1\n1\t2\t.\tC\tG\t.\tPASS\t.\tGT\t0/0\t1/1';
  await page.locator('[data-control="input"]').setInputFiles({
    name: 'cohort.vcf.gz', mimeType: 'application/gzip', buffer: Buffer.from(gzipSync(strToU8(vcf))),
  });
  await expect.poll(async () => (await readStats(page)).samples).toBe(2);
  expect((await readStats(page)).kind).toBe('variants');
  expect((await readStats(page)).variantSites).toBe(2);

  const firstRecord = vcf.indexOf('1\t1\t');
  const concatenatedGzip = new Uint8Array([
    ...gzipSync(strToU8(vcf.slice(0, firstRecord))),
    ...gzipSync(strToU8(vcf.slice(firstRecord))),
  ]);
  await page.locator('[data-control="input"]').setInputFiles({
    name: 'cohort-multimember.vcf.gz',
    mimeType: 'application/gzip',
    buffer: Buffer.from(concatenatedGzip),
  });
  await expect.poll(async () => (await readStats(page)).variantSites).toBe(2);

  await page.evaluate(async (compressed) => {
    await window.networkWidget.load({
      compressedVcf: new Uint8Array(compressed),
      compressedFormat: 'vcf.gz',
    });
  }, Array.from(concatenatedGzip));
  await expect.poll(async () => (await readStats(page)).variantSites).toBe(2);

  await page.locator('[data-control="input"]').setInputFiles({
    name: 'cohort.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync({ 'cohort.vcf': strToU8(vcf) })),
  });
  await expect.poll(async () => (await readStats(page)).samples).toBe(2);
  expect((await readStats(page)).genotypes).toBe(2);
});

test('uploads compressed FASTA archives', async ({ page }) => {
  const fasta = '>a\nACGT\n>b\nACGA';
  await page.locator('[data-control="input"]').setInputFiles({
    name: 'cohort.fasta.gz', mimeType: 'application/gzip', buffer: Buffer.from(gzipSync(strToU8(fasta))),
  });
  await expect.poll(async () => (await readStats(page)).samples).toBe(2);
  await page.locator('[data-control="input"]').setInputFiles({
    name: 'cohort.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync({ 'cohort.fasta': strToU8(fasta) })),
  });
  await expect.poll(async () => (await readStats(page)).samples).toBe(2);
  expect((await readStats(page)).kind).toBe('alignment');
});

test('SVG, PNG, and PDF exports download successfully', async ({ page }) => {
  test.setTimeout(60000);
  await page.locator('[data-tab="export"]').click();
  for (const format of ['svg', 'png', 'pdf']) {
    const download = page.waitForEvent('download');
    await page.locator('[data-control="export-format"]').selectOption(format);
    await page.locator('[data-action="export"]').click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(`minimum-spanning-network.${format}`);
    expect(await file.failure()).toBeNull();
  }
  await expect(page.locator('.msnw-notice')).toBeEmpty();
});

test('collapsed singleton genotypes keep their genotype labels', async ({ page }) => {
  await page.evaluate(() => window.networkWidget.setDistanceCutoff(0));
  const labels = await page.locator('.msnw-node text').allTextContents();
  expect(labels).toContain('S001');
  expect(labels).not.toContain('C1');
});

test('group selection recomputes an MSN and custom color controls update the palette', async ({ page }) => {
  await page.evaluate(async () => {
    await window.networkWidget.load({
      fasta: '>A1\nAAAA\n>B1\nAAAA\n>A2\nAAAT\n>B2\nTTTT',
      metadata: [
        { id: 'A1', group: 'A', year: 2020, elevation: 10, color_by: 'year; group' }, { id: 'B1', group: 'B', year: 2021, elevation: 20, color_by: 'year; group' },
        { id: 'A2', group: 'A', year: 2022, elevation: 30, color_by: 'year; group' }, { id: 'B2', group: 'B', year: 2023, elevation: 40, color_by: 'year; group' },
      ],
    });
  });
  await page.locator('[data-tab="network"]').click();
  await page.locator('[data-control="group-by"]').selectOption('group');
  await page.locator('[data-control="group-value"]').selectOption({ label: 'A' });
  await expect.poll(async () => (await readStats(page)).samples).toBe(2);
  const groupedIds = await page.evaluate(() => window.networkWidget.getGraph().nodes().sort());
  expect(groupedIds).toEqual(['A1', 'A2']);
  const colorOptions = await page.locator('[data-control="color"] option').allTextContents();
  expect(colorOptions).toContain('year');
  expect(colorOptions).toContain('group');
  expect(colorOptions).not.toContain('elevation');
  expect(colorOptions).not.toContain('color_by');
  await page.locator('[data-control="color"]').selectOption('year');
  await expect(page.locator('.msnw-legends svg[aria-label="year continuous color scale"]')).toHaveCount(1);
  const initialColors = await page.locator('.msnw-pie path').evaluateAll(paths => paths.map(path => path.getAttribute('fill')));
  expect(initialColors.length).toBeGreaterThan(0);
  expect(initialColors.some(color => color !== '#287b78')).toBe(true);
  await page.locator('[data-action="toggle-palette"]').click();
  const originalPalette = await page.locator('[data-palette-stop]').evaluateAll(inputs => inputs.map(input => input.value));
  await page.locator('[data-palette-stop="0"]').evaluate(input => { input.value = '#ff0000'; input.dispatchEvent(new Event('input', { bubbles: true })); });
  const customColors = await page.locator('.msnw-pie path').evaluateAll(paths => paths.map(path => path.getAttribute('fill')));
  expect(customColors).not.toEqual(initialColors);
  await page.locator('[data-action="palette-remove"]').click();
  await expect(page.locator('[data-palette-stop]')).toHaveCount(3);
  await page.locator('[data-action="palette-remove"]').click();
  await expect(page.locator('[data-palette-stop]')).toHaveCount(2);
  await expect(page.locator('[data-action="palette-remove"]')).toBeDisabled();
  await page.locator('[data-action="palette-add"]').click();
  await expect(page.locator('[data-palette-stop]')).toHaveCount(3);
  await page.locator('[data-action="palette-add"]').click();
  await expect(page.locator('[data-palette-stop]')).toHaveCount(4);
  for (let index = 0; index < originalPalette.length; index++) {
    await page.locator(`[data-palette-stop="${index}"]`).evaluate((input, value) => {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, originalPalette[index]);
  }
  await page.locator('[data-control="font"]').selectOption('serif');
  await page.evaluate(() => window.networkWidget.setDistanceCutoff(0.1));
  const recolored = await page.locator('.msnw-pie path').evaluateAll(paths => paths.map(path => path.getAttribute('fill')));
  expect(recolored).toEqual(initialColors);
  await page.locator('[data-control="group-value"]').selectOption('');
  await expect.poll(async () => (await readStats(page)).samples).toBe(4);
});

test('similarity matrix uploads infer their type from the diagonal', async ({ page }) => {
  await page.locator('[data-control="input"]').setInputFiles({
    name: 'similarity.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ids: ['x', 'y'], matrix: [[1, 0.8], [0.8, 1]] })),
  });
  await expect.poll(async () => (await readStats(page)).samples).toBe(2);
  await page.locator('[data-tab="labels"]').click();
  const weight = await page.evaluate(() => window.networkWidget.getGraph().getEdgeAttribute(window.networkWidget.getGraph().edges()[0], 'weight'));
  expect(weight).toBeCloseTo(0.2);
  await expect(page.locator('[data-control="edge-display"]')).toHaveValue('similarity');
  await expect(page.locator('[data-value="distance-cutoff"]')).toHaveText('1');
  const originalCutoff = await page.evaluate(() => window.networkWidget.getState().distanceCutoff);
  await page.locator('[data-control="edge-display"]').selectOption('dissimilarity');
  await expect(page.locator('[data-control="edge-display"]')).toHaveValue('dissimilarity');
  await expect.poll(() => page.evaluate(() => window.networkWidget.getGraph().getEdgeAttribute(window.networkWidget.getGraph().edges()[0], 'weight'))).toBeCloseTo(weight);
  await expect.poll(() => page.evaluate(() => window.networkWidget.getState().distanceCutoff)).toBeCloseTo(originalCutoff);
  await page.locator('[data-control="edge-display"]').selectOption('similarity');
  await expect(page.locator('[data-control="edge-display"]')).toHaveValue('similarity');
  await page.evaluate(() => window.networkWidget.setDistanceCutoff(0.1));
  await expect.poll(() => page.evaluate(() => window.networkWidget.getState().distanceCutoff)).toBeCloseTo(0.1);
});

test('matrix values stay in their units and edge-measure edits remain dataset-scoped', async ({ page }) => {
  await page.evaluate(async () => {
    const { msnWidget } = await import('/src/index.js');
    const host = document.createElement('div');
    host.id = 'matrix-measure-widget';
    host.style.width = '900px';
    host.style.height = '700px';
    document.body.append(host);
    window.originalMatrixForWidgetTest = {
      ids: ['a', 'b', 'c'],
      matrix: [[0, 4, 8], [4, 0, 6], [8, 6, 0]],
      type: 'distance',
      title: 'SNP differences',
      unit: 'SNPs',
    };
    window.matrixMeasureWidget = msnWidget(host, [
      {
        name: 'Counts',
        distanceMatrix: window.originalMatrixForWidgetTest,
      },
      {
        name: 'Similarity',
        distanceMatrix: {
          ids: ['x', 'y'],
          matrix: [[1, 0.8], [0.8, 1]],
          type: 'similarity',
          title: 'Identity',
          unit: 'score',
        },
      },
    ]);
    await window.matrixMeasureWidget.ready;
  });
  const widget = page.locator('#matrix-measure-widget');
  await expect(widget.locator('[data-control="edge-display"]')).toHaveValue('dissimilarity');
  await expect(widget.locator('[data-control="measure-title"]')).toHaveValue('Custom');
  await expect(widget.locator('[data-control="measure-title-custom"]')).toHaveValue('SNP differences');
  await expect(widget.locator('[data-control="measure-unit"]')).toHaveValue('SNPs');
  await widget.locator('[data-tab="labels"]').click();
  await expect(widget.locator('[data-control="edge-display"]')).toBeVisible();
  const initial = await page.evaluate(() => {
    const graph = window.matrixMeasureWidget.getGraph();
    return graph.edges().map((key) => graph.getEdgeAttribute(key, 'weight')).sort((a, b) => a - b);
  });
  expect(initial).toEqual([4, 6]);
  await expect.poll(() => page.evaluate(() => window.matrixMeasureWidget.getState().distanceCutoff)).toBe(0);
  await expect(widget.locator('.msnw-edge-label')).toHaveText(['4', '6']);
  await expect(widget.locator('.msnw-legends svg[aria-label="Edge dissimilarity: SNP differences (SNPs)"]')).toHaveCount(1);
  await expect(widget.locator('.msnw-legends svg[aria-label="Edge dissimilarity: SNP differences (SNPs)"] text').first()).toContainText('(SNPs)');
  await expect(widget.locator('.msnw-legends svg[aria-label="Edge dissimilarity: SNP differences (SNPs)"] text').last()).toHaveText('6');
  await expect(widget.locator('[data-value="distance-cutoff"]')).toHaveText('0 SNPs');

  await widget.locator('[data-control="distance-cutoff"]').evaluate((input) => {
    input.value = '5';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect.poll(() => page.evaluate(() => window.matrixMeasureWidget.getState().distanceCutoff)).toBe(5);
  await widget.locator('[data-control="measure-title"]').selectOption('Custom');
  await widget.locator('[data-control="measure-title-custom"]').fill('Genetic distance');
  await widget.locator('[data-control="measure-title-custom"]').dispatchEvent('change');
  await expect(widget.locator('.msnw-legends svg[aria-label="Edge dissimilarity: Genetic distance (SNPs)"]')).toHaveCount(1);
  expect(await page.evaluate(() => window.matrixMeasureWidget.getGraph().edges().map((key) => window.matrixMeasureWidget.getGraph().getEdgeAttribute(key, 'weight')).sort((a, b) => a - b))).toEqual([4, 6]);

  await widget.locator('[data-tab="data"]').click();
  await widget.locator('[data-control="dataset"]').selectOption('1');
  await expect(widget.locator('[data-control="edge-display"]')).toHaveValue('dissimilarity');
  await expect(widget.locator('[data-control="measure-title"]')).toHaveValue('Custom');
  await expect(widget.locator('[data-control="measure-title-custom"]')).toHaveValue('Identity');
  await expect(widget.locator('[data-control="measure-unit"]')).toHaveValue('score');
  await expect(widget.locator('[data-value="distance-cutoff"]')).toHaveText('0 score');
  await widget.locator('[data-tab="labels"]').click();
  await widget.locator('[data-control="measure-title-custom"]').fill('Pairwise identity');
  await widget.locator('[data-control="measure-title-custom"]').dispatchEvent('change');

  await widget.locator('[data-tab="data"]').click();
  await widget.locator('[data-control="dataset"]').selectOption('0');
  await expect(widget.locator('[data-control="measure-title"]')).toHaveValue('Custom');
  await expect(widget.locator('[data-control="measure-title-custom"]')).toHaveValue('Genetic distance');
  await expect(widget.locator('[data-control="measure-unit"]')).toHaveValue('SNPs');
  await expect.poll(() => page.evaluate(() => window.matrixMeasureWidget.getState().distanceCutoff)).toBe(5);
  await expect.poll(() => page.evaluate(() => window.matrixMeasureWidget.getState().stats.measure.title)).toBe('Genetic distance');
  expect(await page.evaluate(() => window.originalMatrixForWidgetTest.title)).toBe('SNP differences');
  expect(await page.evaluate(() => window.originalMatrixForWidgetTest.matrix[0][1])).toBe(4);

  await widget.locator('[data-control="export-format"]').evaluate((select) => { select.value = 'svg'; });
  await widget.locator('[data-tab="export"]').click();
  const downloadPromise = page.waitForEvent('download');
  await widget.locator('[data-action="export"]').click();
  const download = await downloadPromise;
  const content = await readFile(await download.path(), 'utf8');
  expect(content).toContain('Genetic distance');
  expect(content).toContain('SNPs');
});

test('incompatible combined matrix measures are rejected', async ({ page }) => {
  const error = await page.evaluate(async () => {
    const { msnWidget } = await import('/src/index.js');
    const host = document.createElement('div');
    host.id = 'mixed-measure-widget';
    host.style.width = '900px';
    host.style.height = '700px';
    document.body.append(host);
    window.mixedMeasureWidget = msnWidget(host, {
      datasets: [
        { distanceMatrix: { ids: ['a', 'b'], matrix: [[0, 1], [1, 0]], title: 'SNP differences', unit: 'SNPs' } },
        { distanceMatrix: { ids: ['x', 'y'], matrix: [[0, 9], [9, 0]], title: 'Geographic distance', unit: 'km' } },
      ],
    });
    try {
      await window.mixedMeasureWidget.ready;
      return null;
    } catch (error) {
      return error.message;
    }
  });
  expect(error).toMatch(/same measure description/);
});

test('Prim construction is deterministic', async ({ page }) => {
  const edges = await page.evaluate(async () => {
    const { msnWidget } = await import('/src/index.js');
    const container = document.createElement('div'); document.body.append(container);
    const data = { fasta: '>a\nAAAA\n>b\nCCAA\n>c\nCACA' };
    const defaultPrim = msnWidget(container, data);
    await defaultPrim.ready;
    const defaultCount = defaultPrim.getGraph().size;
    defaultPrim.destroy();
    const tiedPrim = msnWidget(container, data, { includeTies: true });
    await tiedPrim.ready;
    const tiedCount = tiedPrim.getGraph().size;
    tiedPrim.destroy(); container.remove();
    return { defaultCount, tiedCount };
  });
  expect(edges).toEqual({ defaultCount: 2, tiedCount: 3 });
});

test('mobile viewport and independent widget lifecycle', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(page.locator('.msnw')).toBeVisible();
  await expect(page.locator('[data-tab="advanced"]')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  const tabs = await page.locator('.msnw-tabs').evaluate(element => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth,
    advancedRight: element.querySelector('[data-tab="advanced"]').getBoundingClientRect().right,
    viewportRight: element.getBoundingClientRect().right,
  }));
  expect(tabs.advancedRight).toBeLessThanOrEqual(tabs.viewportRight);
  await page.locator('[data-tab="advanced"]').click();
  const mobileRange = page.locator('[data-control="repulsion-distance"]');
  await expect(mobileRange).toBeVisible();
  await expect(mobileRange).toHaveValue('1025');
  await expect(page.locator('[data-action="refresh-layout"]')).toBeVisible();
  const mobileRangeLayout = await mobileRange.evaluate(input => {
    const label = input.closest('label');
    const slider = input.getBoundingClientRect();
    const output = label.querySelector('output').getBoundingClientRect();
    return {
      display: getComputedStyle(label).display,
      sameLine: Math.abs((slider.top + slider.height / 2) - (output.top + output.height / 2)) < 2,
    };
  });
  expect(mobileRangeLayout.display).toBe('flex');
  expect(mobileRangeLayout.sameLine).toBe(true);
  await mobileRange.focus();
  await mobileRange.press('ArrowLeft');
  await expect(mobileRange).toHaveValue('1000');
  await expect(page.locator('[data-value="repulsion-distance"]')).toHaveText('1000');
  await mobileRange.press('ArrowRight');
  await expect(mobileRange).toHaveValue('1025');
  await expect(page.locator('[data-value="repulsion-distance"]')).toHaveText('Unlimited');
  const initialBounds = await page.locator('.msnw').evaluate(element => {
    const { right, bottom } = element.getBoundingClientRect();
    return { right, bottom, viewportWidth: innerWidth, viewportHeight: innerHeight };
  });
  expect(initialBounds.right).toBeLessThanOrEqual(initialBounds.viewportWidth);
  expect(initialBounds.bottom).toBeLessThanOrEqual(initialBounds.viewportHeight);
  await page.setViewportSize({ width: 375, height: 480 });
  await expect.poll(() => page.locator('.msnw').evaluate(element => {
    return Math.abs(Number(element.querySelector('.msnw-canvas').getAttribute('height')) - element.querySelector('.msnw-plot').getBoundingClientRect().height);
  })).toBeLessThan(1);
  const shortViewport = await page.locator('.msnw').evaluate(element => ({
    widgetBottom: element.getBoundingClientRect().bottom,
    plotHeight: element.querySelector('.msnw-plot').getBoundingClientRect().height,
    canvasHeight: Number(element.querySelector('.msnw-canvas').getAttribute('height')),
    viewportHeight: innerHeight,
  }));
  expect(shortViewport.widgetBottom).toBeLessThanOrEqual(shortViewport.viewportHeight);
  expect(shortViewport.plotHeight).toBeLessThan(440);
  expect(shortViewport.canvasHeight).toBeCloseTo(shortViewport.plotHeight, 0);
  const result = await page.evaluate(async () => {
    const { msnWidget } = await import('/src/index.js');
    const container = document.createElement('div'); document.body.append(container);
    const second = msnWidget(container, { fasta: '>x\nAA\n>y\nAT' });
    await second.ready;
    const count = second.getGraph().order;
    second.destroy();
    return { count, empty: container.children.length === 0, original: window.networkWidget.getGraph().order };
  });
  expect(result).toEqual({ count: 2, empty: true, original: 24 });
});

test('metadata stays with its dataset across sequential loads', async ({ page }) => {
  await page.evaluate(async () => {
    window.datasetWithMetadata = { fasta: '>a\nAAAA\n>b\nAAAT', metadata: [
      { name: 'Population', data: 'sample_id,population\na,North\nb,South' },
      { name: 'Dates', data: 'sample_id,year\na,2024\nb,2025' },
    ] };
    await window.networkWidget.load(window.datasetWithMetadata);
  });
  await page.locator('[data-control="metadata-table"]').selectOption('1');
  await page.evaluate(() => window.networkWidget.load({ fasta: '>x\nGGGG\n>y\nGGGT' }));
  await expect(page.locator('[data-control="metadata-table"] option')).toHaveCount(1);
  await expect(page.locator('[data-control="group-by"] option')).toHaveCount(1);
  await page.evaluate(() => window.networkWidget.load(window.datasetWithMetadata));
  await expect(page.locator('[data-control="metadata-table"] option')).toHaveCount(3);
  await expect(page.locator('[data-control="metadata-table"]')).toHaveValue('1');
  await page.locator('[data-tab="network"]').click();
  await expect(page.locator('[data-control="group-by"]')).toContainText('year');
  await expect(page.locator('[data-control="group-by"]')).not.toContainText('population');
});

test('metadata ID-column dropdown chooses among configured candidates', async ({ page }) => {
  await page.evaluate(async () => {
    const { msnWidget } = await import('/src/index.js');
    const container = document.createElement('div'); document.body.append(container);
    window.idColumnWidget = msnWidget(container, { fasta: '>a\nAA\n>b\nAT' });
    await window.idColumnWidget.ready;
  });
  const widget = page.locator('.msnw').nth(1);
  await widget.locator('[data-control="metadata"]').setInputFiles({
    name: 'metadata.csv', mimeType: 'text/csv',
    buffer: Buffer.from('sample_id,isolate,population,color_by\na,b,North,population\nb,a,South,population'),
  });
  const idColumn = widget.locator('[data-control="metadata-id-column"]');
  await expect(idColumn).toBeEnabled();
  await expect(idColumn.locator('option')).toHaveCount(2);
  await expect(idColumn).toHaveValue('sample_id');
  expect(await page.evaluate(() => window.idColumnWidget.getGraph().getNodeAttribute('a', 'records')[0].population)).toBe('North');
  await widget.locator('[data-tab="labels"]').click();
  const colorOptions = await widget.locator('[data-control="color"] option').allTextContents();
  expect(colorOptions).toContain('population');
  expect(colorOptions).not.toContain('color_by');
  expect(colorOptions).not.toContain('isolate');
  await widget.locator('[data-tab="data"]').click();
  await idColumn.selectOption('isolate');
  await expect.poll(() => page.evaluate(() => window.idColumnWidget.getGraph().getNodeAttribute('a', 'records')[0].population)).toBe('South');
  await page.evaluate(() => window.idColumnWidget.destroy());
});

test('recalculating without hidden nodes restores the source MSN when unhidden', async ({ page }) => {
  await page.evaluate(async () => {
    const { msnWidget } = await import('/src/index.js');
    const container = document.createElement('div'); document.body.append(container);
    window.recalculatedWidget = msnWidget(container, { fasta: '>a\nAAAA\n>b\nAAAT\n>c\nTTTT' }, { distanceCutoff: 0.1 });
    await window.recalculatedWidget.ready;
  });
  const widget = page.locator('.msnw').nth(1);
  const cluster = widget.locator('.msnw-canvas g[role="button"]').first();
  await cluster.focus();
  await cluster.press('Space');
  await expect(widget.locator('.msnw-hide')).toBeVisible();
  await widget.locator('.msnw-hide').click();
  await expect(widget.locator('[data-action="recalculate-hidden"]')).toBeEnabled();
  await widget.locator('[data-action="recalculate-hidden"]').click();
  await expect.poll(() => page.evaluate(() => window.recalculatedWidget.getState().stats.samples)).toBe(2);
  await expect(widget.locator('[data-action="unhide"]')).toHaveText('Restore original network');
  await widget.locator('[data-action="unhide"]').click();
  await expect.poll(() => page.evaluate(() => window.recalculatedWidget.getState().stats.samples)).toBe(3);
  expect(await page.evaluate(() => window.recalculatedWidget.getGraph().order)).toBe(3);
  await page.evaluate(() => window.recalculatedWidget.destroy());
});

test('cluster boundaries drag all members and allow Shift-lasso from their interiors', async ({ page }) => {
  await page.evaluate(async () => {
    await window.networkWidget.load({ fasta: `>a\n${'A'.repeat(20)}\n>b\n${'A'.repeat(19)}T\n>c\n${'T'.repeat(20)}` });
    window.networkWidget.setDistanceCutoff(0.1);
    window.networkWidget.setView('full');
  });
  await page.locator('[data-tab="controls"]').click();
  await page.locator('[data-control="auto"]').uncheck();
  await page.waitForTimeout(1500);
  const cluster = page.locator('.msnw-canvas circle[role="button"]').first();
  await cluster.scrollIntoViewIfNeeded();
  const center = await cluster.evaluate(element => {
    const cx = Number(element.getAttribute('cx')), cy = Number(element.getAttribute('cy')), r = Number(element.getAttribute('r'));
    const matrix = element.getScreenCTM();
    const center = new DOMPoint(cx, cy).matrixTransform(matrix);
    for (const [dx, dy] of [[0, 0.5], [0, -0.5], [0.5, 0], [-0.5, 0]]) {
      const point = new DOMPoint(cx + dx * r, cy + dy * r).matrixTransform(matrix);
      if (document.elementFromPoint(point.x, point.y) === element) return { x: point.x, y: point.y, cx: center.x };
    }
    throw new Error('No unobstructed cluster interior point found.');
  });
  await page.mouse.move(center.x, center.y); await page.mouse.down();
  await page.mouse.move(center.x + 50, center.y + 35, { steps: 10 });
  await expect(page.locator('[data-action="hide"]')).toBeHidden();
  await page.mouse.up();
  const selected = await page.evaluate(() => window.networkWidget.getState().selected.sort());
  expect(selected).toEqual(['a', 'b']);
  const movedCenter = await cluster.evaluate(element => {
    const point = new DOMPoint(Number(element.getAttribute('cx')), Number(element.getAttribute('cy'))).matrixTransform(element.getScreenCTM());
    return { x: point.x, y: point.y };
  });
  expect(movedCenter.x).toBeGreaterThan(center.cx + 20);
  await page.keyboard.down('Shift');
  await page.mouse.move(movedCenter.x, movedCenter.y); await page.mouse.down();
  await page.mouse.move(movedCenter.x + 30, movedCenter.y + 30, { steps: 5 });
  await expect(page.locator('.msnw-canvas > path')).toHaveAttribute('d', /M/);
  await page.mouse.up(); await page.keyboard.up('Shift');
});

test('self-contained synchronous bundle runs from a file URL', async ({ page }) => {
  await page.goto(new URL('../offline-demo.html', import.meta.url).href);
  await page.evaluate(() => window.offlineWidget.ready);
  let state = await page.evaluate(() => window.offlineWidget.getState());
  expect(state.stats.samples).toBe(4);
  expect(state.stats.kind).toBe('alignment');
  await expect(page.locator('.msnw')).toBeVisible();
  await page.evaluate(() => window.offlineWidget.load({ fasta: '>a\nAAAAAAAA\n>b\nAAAAAAAT\n>c\nAAAATAAT' }));
  await page.locator('[data-tab="labels"]').click();
  await page.locator('[data-control="edge-display"]').selectOption('mutation');
  await expect.poll(() => page.evaluate(() => window.offlineWidget.getState().stats.measure.mode)).toBe('count');
  state = await page.evaluate(() => {
    const graph = window.offlineWidget.getGraph();
    return {
      weights: graph.edges().map(edge => graph.getEdgeAttribute(edge, 'weight')),
      measure: window.offlineWidget.getState().stats.measure,
    };
  });
  expect(state.weights.every(Number.isInteger)).toBe(true);
  expect(state.measure.unit).toBe('bases');
  await page.locator('[data-tab="export"]').click();
  const svgDownload = page.waitForEvent('download');
  await page.locator('[data-control="export-format"]').selectOption('svg');
  await page.locator('[data-action="export"]').click();
  const svgPath = await (await svgDownload).path();
  expect(await readFile(svgPath, 'utf8')).toContain('Base difference');
  const download = page.waitForEvent('download');
  await page.locator('[data-control="export-format"]').selectOption('pdf');
  await page.locator('[data-action="export"]').click();
  expect((await download).suggestedFilename()).toBe('minimum-spanning-network.pdf');
});

test('slow earlier uploads cannot replace newer files', async ({ page }) => {
  await page.evaluate(() => {
    const original = File.prototype.text;
    File.prototype.text = async function() {
      if (this.name === 'slow.fasta') await new Promise(resolve => { window.releaseSlowFile = resolve; });
      return original.call(this);
    };
  });
  await page.locator('[data-control="input"]').setInputFiles({ name: 'slow.fasta', mimeType: 'text/plain', buffer: Buffer.from('>slow\nAA') });
  await page.locator('[data-control="input"]').setInputFiles({ name: 'new.fasta', mimeType: 'text/plain', buffer: Buffer.from('>new\nAT') });
  await expect.poll(async () => (await readStats(page)).samples).toBe(1);
  await page.evaluate(() => window.releaseSlowFile());
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.networkWidget.getGraph().nodes())).toEqual(['new']);
});

test('lasso selects enclosed nodes and graph snapshots do not mutate widget metadata', async ({ page }) => {
  await page.evaluate(() => window.networkWidget.setDistanceCutoff(0));
  const node = page.locator('.msnw-canvas g[role="button"]').first();
  await node.scrollIntoViewIfNeeded();
  const point = await node.evaluate(element => {
    const center = new DOMPoint(0, 0).matrixTransform(element.getScreenCTM());
    return { x: center.x, y: center.y };
  });
  await page.keyboard.down('Shift');
  await page.mouse.move(point.x - 30, point.y - 30); await page.mouse.down();
  await page.mouse.move(point.x + 30, point.y - 30, { steps: 4 });
  await page.mouse.move(point.x + 30, point.y + 30, { steps: 4 });
  await page.mouse.move(point.x - 30, point.y + 30, { steps: 4 });
  await page.mouse.move(point.x - 30, point.y - 30, { steps: 4 });
  await page.mouse.up(); await page.keyboard.up('Shift');
  expect(await page.evaluate(() => window.networkWidget.getState().selected)).toContain('S001');
  const population = await page.evaluate(() => {
    const copy = window.networkWidget.getGraph();
    copy.getNodeAttribute('S001', 'records')[0].population = 'Changed';
    return window.networkWidget.getGraph().getNodeAttribute('S001', 'records')[0].population;
  });
  expect(population).toBe('Coastal');
});

test('unified network controls expose add-back and mode-independent labels', async ({ page }) => {
  await expect(page.locator('[data-control="export-format"] option[value="json"]')).toHaveCount(0);
  await expect(page.locator('[data-control="include-ties"]')).toBeVisible();
  await expect(page.locator('[data-control="include-reticulations"]')).toBeVisible();
  await expect(page.locator('[data-control="tau"]')).toBeDisabled();
  await expect(page.locator('[data-action="recalculate-hidden"]')).toBeVisible();
  await page.locator('[data-control="include-ties"]').check();
  await expect.poll(() => page.evaluate(() => window.networkWidget.getState().includeTies)).toBe(true);
  await expect(page.locator('[data-control="tau"]')).toBeDisabled();
  await page.locator('[data-control="include-reticulations"]').check();
  await expect(page.locator('[data-control="tau"]')).toBeEnabled();
  await expect.poll(() => page.evaluate(() => window.networkWidget.getState().includeReticulations)).toBe(true);
});
