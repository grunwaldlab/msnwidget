import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import Graph from 'graphology';
import { gzipSync, strToU8, zipSync } from 'fflate';
import { deriveDisplayGraph } from '../src/display.js';
import { combineDistanceDatasets, findMetadataIdColumns, parseDataset, parseDistanceMatrix, parseFasta, parseMetadata, parseVcf } from '../src/parsers.js';
import {
  packDNA, distancePacked,
  buildDistanceMatrix, buildDistanceDetails, graphFromDistanceMatrix, computeMSNFromDistanceMatrix, addReticulationEdges, clusterByDistanceCutoff,
  collapseToClusterGraph, summarizeMetadata, buildNetwork, graphologyToD3,
} from '../src/network.js';

test('FASTA normalizes lowercase and ambiguity; validates alignment and IDs', () => {
  const data = parseFasta('>a description\nacgt\nNR\n>b\nACGT--');
  assert.deepEqual(data.samples, [{ id: 'a', sequence: 'ACGTNN' }, { id: 'b', sequence: 'ACGTNN' }]);
  for (const input of ['ACGT', '>a\nAC\n>b\nA', '>a\nX', '>a\nA\n>a\nT', '>a']) {
    assert.throws(() => parseFasta(input));
  }
});

test('packed comparison counts nucleotide changes once and excludes missing sites', () => {
  assert.equal(distancePacked(packDNA('ACGTN'), packDNA('TCGTA')), 0.25);
  assert.equal(distancePacked(packDNA('A'.repeat(16) + 'A'), packDNA('A'.repeat(16) + 'T')), 1 / 17);
  assert.equal(distancePacked(packDNA('ACGT'), packDNA('TGCA')), 1);
  assert.throws(() => distancePacked(packDNA('NN'), packDNA('AC')), /jointly called/);
  assert.throws(() => distancePacked(packDNA('A'), packDNA('AA')), /equal lengths/);
  assert.throws(() => packDNA('X'));
});

test('packed distances match reference dissimilarities across block boundaries', () => {
  let seed = 37;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
  for (const length of [1, 15, 16, 17, 31, 32, 65, 1001]) {
    const samples = Array.from({ length: 6 }, (_, i) => ({ id: String(i), sequence: Array.from({ length }, (_, j) => j === 0 ? 'A' : 'ACGTN'[random() % 5]).join('') }));
    assert.deepEqual(buildDistanceMatrix(samples, 'bitwise'), buildDistanceMatrix(samples, 'proportion'));
  }
});

test('sequence network measures provide true pairwise counts and proportions', () => {
  const samples = parseFasta('>a\nAAAAAAAAAA\n>b\nCCNNNNNNNN\n>c\nAACCAAAAAA').samples;
  const proportions = buildDistanceDetails(samples);
  const counts = buildDistanceDetails(samples, 'bitwise', { mode: 'count' });
  assert.deepEqual(Array.from(counts.matrix), [0, 2, 2, 2, 0, 2, 2, 2, 0]);
  assert.deepEqual(Array.from(counts.differenceCountMatrix), Array.from(counts.matrix));
  assert.equal(proportions.matrix[1], 1);
  assert.equal(proportions.matrix[2], 0.2);
  assert.equal(proportions.matrix[5], 1);
  assert.equal(counts.measure.mode, 'count');
  assert.equal(counts.measure.unit, 'bases');
  const countNetwork = buildNetwork({ ...parseFasta('>a\nAAAAAAAAAA\n>b\nCCNNNNNNNN\n>c\nAACCAAAAAA'), measure: { mode: 'count' } });
  assert.ok(countNetwork.graph.edges().every((edge) => Number.isInteger(countNetwork.graph.getEdgeAttribute(edge, 'weight'))));
  assert.ok(countNetwork.graph.edges().every((edge) => Number.isInteger(countNetwork.graph.getEdgeAttribute(edge, 'differenceCount'))));
  assert.equal(countNetwork.stats.measure.mode, 'count');
});

test('VCF compares unordered GT calls and treats partial calls as missing', () => {
  const input = '##fileformat=VCFv4.2\n##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\ta\tb\n1\t1\t.\tA\tC,G\t.\tPASS\t.\tGT\t0|1\t1/0\n1\t2\t.\tA\tT\t.\tPASS\t.\tGT\t0/.\t1/1';
  const data = parseVcf(input);
  assert.deepEqual(data.samples[0].variants, ['0/1', null]);
  assert.deepEqual(data.samples[1].variants, ['0/1', '1/1']);
  assert.equal(buildDistanceMatrix(data.samples)[1], 0);
  const calls = buildDistanceDetails(data.samples, 'bitwise', { mode: 'count' });
  assert.equal(calls.matrix[1], 0);
  assert.equal(calls.measure.title, 'Different genotype calls');
  assert.equal(calls.measure.unit, 'genotype calls');
  assert.equal(calls.mutationMatrix, calls.differenceCountMatrix);
  const differentCalls = parseVcf(input.replace('0|1\t1/0', '0|0\t1/1'));
  assert.equal(buildDistanceDetails(differentCalls.samples, 'bitwise', { mode: 'count' }).matrix[1], 1);
  assert.throws(() => parseVcf(input.replace('1/1', '2/2')), /Invalid GT/);
  assert.throws(() => parseVcf(input.replace('0/.', '99/.')), /Invalid GT/);
  assert.throws(() => parseVcf(input.replace('0|1\t1/0', '0|1')), /column count/);
});

test('VCF MSN construction completes without mode-specific processing', () => {
  const input = '##fileformat=VCFv4.2\n##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\ta\tb\tc\td\n1\t1\t.\tA\tT\t.\tPASS\t.\tGT\t0/0\t0/1\t1/1\t0/0\n1\t2\t.\tA\tG\t.\tPASS\t.\tGT\t0/0\t0/0\t1/1\t0/1';
  const result = buildNetwork(parseVcf(input));
  assert.ok(result.graph);
});

test('parseDataset accepts gzip files and ZIP archives with exactly one VCF', () => {
  const vcf = '##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\ta\tb\n1\t1\t.\tA\tT\t.\tPASS\t.\tGT\t0/1\t1/1\n1\t2\t.\tC\tG\t.\tPASS\t.\tGT\t0/0\t1/1';
  const expected = parseVcf(vcf);
  assert.deepEqual(parseDataset(gzipSync(strToU8(vcf)), 'vcf.gz'), expected);
  assert.deepEqual(parseDataset(zipSync({ 'nested/data.vcf': strToU8(vcf) }), 'vcf.zip'), expected);
  assert.deepEqual(parseDataset(zipSync({ 'nested/data.vcf': strToU8(vcf) }), 'zip'), expected);
  assert.throws(() => parseDataset(zipSync({ 'a.vcf': strToU8(vcf), 'b.vcf': strToU8(vcf) }), 'vcf.zip'), /exactly one/);

  const firstRecord = vcf.indexOf('1\t1\t');
  const header = vcf.slice(0, firstRecord);
  const records = vcf.slice(firstRecord);
  const concatenatedGzip = new Uint8Array([
    ...gzipSync(strToU8(header)),
    ...gzipSync(strToU8(records)),
  ]);
  assert.deepEqual(parseDataset(concatenatedGzip, 'vcf.gz'), expected);
  assert.deepEqual(
    parseDataset(zipSync({ 'nested/data.vcf.gz': concatenatedGzip }), 'zip'),
    expected,
  );
  const truncatedSecondMember = new Uint8Array([
    ...gzipSync(strToU8(header)),
    ...gzipSync(strToU8(records)).slice(0, -4),
  ]);
  assert.throws(() => parseDataset(truncatedSecondMember, 'vcf.gz'), /EOF|gzip/i);
  assert.throws(
    () => parseDataset(gzipSync(strToU8(vcf)).slice(0, -4), 'vcf.gz'),
    /EOF|gzip/i,
  );
  assert.throws(() => parseDataset(new Uint8Array([1, 2, 3]), 'vcf.gz'), /gzip/i);
});

test('nested alignment datasets share metadata without merging their networks', () => {
  const first = parseFasta('>ref-a\nACGT\n>sample-a\nACGA\n>sample-b\nACGG');
  const second = parseFasta('>ref-b\nTTTT\n>sample-a\nTTTA\n>sample-c\nTTTG');
  const result = buildNetwork({
    datasets: [
      { ...first, metadata: [{ id: 'ref-a', type: 'reference' }, { id: 'sample-a', group: 'control' }, { id: 'sample-b', group: 'case' }] },
      { ...second, metadata: [{ id: 'ref-b', type: 'reference' }, { id: 'sample-a', group: 'control' }, { id: 'sample-c', group: 'case' }] },
    ],
  });

  assert.equal(result.stats.samples, 6);
  assert.equal(result.stats.components, 2);
  assert.deepEqual(result.metadata.map((row) => row.id), [
    '1::ref-a', '1::sample-a', '1::sample-b',
    '2::ref-b', '2::sample-a', '2::sample-c',
  ]);
  assert.equal(result.metadata[1].group, 'control');
  assert.equal(result.metadata[4].group, 'control');
});

test('combined sequence components require the same measure description', () => {
  const countPart = { ...parseFasta('>a\nAAAA\n>b\nAAAT'), measure: { mode: 'count' } };
  const proportionPart = { ...parseFasta('>c\nCCCC\n>d\nCCCT'), measure: { mode: 'proportion' } };
  assert.throws(() => buildNetwork({ datasets: [countPart, proportionPart] }), /same measure description/);
});

test('combined distance datasets keep disconnected pairs independent of distance magnitude', () => {
  const first = parseDistanceMatrix({ ids: ['a', 'b'], matrix: [[0, 1], [1, 0]], title: 'SNP differences', unit: 'SNPs' });
  const second = parseDistanceMatrix({ ids: ['c', 'd'], matrix: [[0, 5], [5, 0]], title: 'SNP differences', unit: 'SNPs' });
  const result = buildNetwork({ datasets: [first, second] });
  assert.equal(result.stats.components, 2);
  assert.equal(result.graph.size, 2);
  assert.equal(result.distanceMatrix, null);
  assert.equal(result.genotypeDistanceMatrix, null);

  const combined = combineDistanceDatasets([
    { samples: first.samples, matrix: first.matrix },
    { samples: second.samples, matrix: second.matrix },
  ]);
  assert.equal(combined.matrix[0 * 4 + 2], 0);
  assert.equal(combined.connectivityMatrix[0 * 4 + 2], 0);
  assert.equal(combined.connectivityMatrix[0 * 4 + 1], 1);
  assert.doesNotMatch(JSON.stringify(combined), /null|Infinity/);
  assert.throws(() => combineDistanceDatasets([
    { samples: [{ id: 'bad-a' }, { id: 'bad-b' }], matrix: new Float64Array([0, Infinity, Infinity, 0]) },
  ]), /finite nonnegative/);
  const directGraph = computeMSNFromDistanceMatrix(combined.samples, combined.matrix, {
    connectivityMatrix: combined.connectivityMatrix,
  }).mst;
  assert.equal(directGraph.size, 2);
  assert.equal(graphFromDistanceMatrix(combined.samples, combined.matrix, {
    connectivityMatrix: combined.connectivityMatrix,
  }).size, 2);

  assert.throws(() => buildNetwork({
    datasets: [
      first,
      parseDistanceMatrix({ ids: ['x', 'y'], matrix: [[0, 9], [9, 0]], title: 'Geographic distance', unit: 'km' }),
    ],
  }), /same measure description/);
});

test('combined datasets require matching source and matrix classes', () => {
  const alignment = parseFasta('>a\nAAAA\n>b\nAAAT');
  const variants = parseVcf('##fileformat=VCFv4.2\n##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\ta\tb\n1\t1\t.\tA\tT\t.\tPASS\t.\tGT\t0/0\t1/1');
  assert.throws(() => buildNetwork({ datasets: [alignment, variants] }), /same data type/);

  const integer = parseDistanceMatrix({ ids: ['a', 'b'], matrix: [[0, 2], [2, 0]] });
  const proportion = parseDistanceMatrix({ ids: ['c', 'd'], matrix: [[0, 0.2], [0.2, 0]] });
  const mixed = parseDistanceMatrix({ ids: ['e', 'f'], type: 'mixed', matrix: [[0, 1.5], [1.5, 0]] });
  assert.equal(integer.matrixClass, 'integer');
  assert.equal(proportion.matrixClass, 'proportion');
  assert.equal(mixed.matrixClass, 'mixed');
  assert.throws(() => buildNetwork({ datasets: [integer, proportion] }), /same matrix class/);
  assert.throws(() => buildNetwork({ datasets: [integer, mixed] }), /same matrix class/);
  assert.doesNotThrow(() => buildNetwork({ datasets: [integer, parseDistanceMatrix({ ids: ['g', 'h'], matrix: [[0, 7], [7, 0]] })] }));
});

test('parseDataset accepts gzip files and ZIP archives with exactly one FASTA', () => {
  const fasta = '>a description\nACGT\n>b\nACGA';
  const expected = parseFasta(fasta);
  assert.deepEqual(parseDataset(gzipSync(strToU8(fasta)), 'fasta.gz'), expected);
  assert.deepEqual(parseDataset(new Uint8Array([
    ...gzipSync(strToU8('>a description\nACGT\n')),
    ...gzipSync(strToU8('>b\nACGA')),
  ]), 'fasta.gz'), expected);
  assert.deepEqual(parseDataset(zipSync({ 'nested/data.fasta': strToU8(fasta) }), 'fasta.zip'), expected);
  assert.deepEqual(parseDataset(zipSync({ 'nested/data.fasta': strToU8(fasta) }), 'zip'), expected);
  assert.throws(() => parseDataset(zipSync({ 'a.fasta': strToU8(fasta), 'b.fasta': strToU8(fasta) }), 'zip'), /exactly one/);
});

test('parseDataset recurses through nested compressed archives', () => {
  const fasta = '>a\nACGT\n>b\nACGA';
  assert.deepEqual(parseDataset(zipSync({ 'alignments/data.fasta.gz': gzipSync(strToU8(fasta)) }), 'zip'), parseFasta(fasta));
});

test('published P. rubi example retains all genotypes and matching metadata', async () => {
  const [vcfBytes, transportBytes, metadataText] = await Promise.all([
    readFile(new URL('../docs/public/data/prubi_gbs.vcf.gz', import.meta.url)),
    readFile(new URL('../docs/public/data/prubi_gbs.vcf.gz.bin', import.meta.url)),
    readFile(new URL('../docs/public/data/population_data.gbs.txt', import.meta.url), 'utf8'),
  ]);
  assert.deepEqual(transportBytes, vcfBytes);
  const dataset = parseDataset(new Uint8Array(vcfBytes), 'vcf.gz');
  const sampleIds = dataset.samples.map((sample) => sample.id);
  const metadata = parseMetadata(metadataText, { sampleIds, idColumn: 'AccessID' });

  assert.equal(dataset.samples.length, 94);
  assert.equal(dataset.samples[0].variants.length, 615);
  assert.equal(new Set(sampleIds).size, 94);
  assert.equal(metadata.length, 94);
  assert.deepEqual(metadata.map((row) => row.id), sampleIds);
  assert.deepEqual(new Set(metadata.map((row) => row.State)), new Set(['CA', 'OR', 'WA']));

  const result = buildNetwork(dataset, {
    metadata,
    measure: { mode: 'count', title: 'Different genotype calls', unit: 'genotype calls' },
  });
  assert.equal(result.stats.samples, 94);
  assert.equal(result.stats.variantSites, 615);
  assert.deepEqual(result.stats.unmatchedMetadata, []);
  assert.equal(result.stats.measure.mode, 'count');
  assert.equal(result.stats.measure.title, 'Different genotype calls');
  assert.equal(result.stats.measure.unit, 'genotype calls');
});

test('distance matrices infer similarity or dissimilarity from their diagonal', () => {
  assert.deepEqual([...parseDistanceMatrix({ ids: ['a', 'b'], matrix: [[0, 0.3], [0.3, 0]] }).matrix], [0, 0.3, 0.3, 0]);
  const integer = parseDistanceMatrix({ ids: ['a', 'b'], matrix: [[0, 2], [2, 0]] });
  assert.deepEqual([...integer.matrix], [0, 2, 2, 0]);
  assert.equal(integer.mutationMatrix, undefined);
  assert.equal(integer.measure.type, 'distance');
  assert.equal(integer.measure.title, 'Distance');
  for (const matrix of [[[0, -1], [-1, 0]], [[0, '0.3'], ['0.3', 0]], [[0, null], [null, 0]], [[0], [0]]]) {
    assert.throws(() => parseDistanceMatrix({ ids: ['a', 'b'], matrix }));
  }
  assert.deepEqual([...parseDistanceMatrix({ ids: ['a', 'b'], matrix: [[0, 0.2], ['ignored', 0]] }).matrix], [0, 0.2, 0.2, 0]);
  assert.deepEqual([...parseDistanceMatrix({ ids: ['a', 'b'], matrix: [[1, 0.7], [0.7, 1]] }).matrix], [0, 0.30000000000000004, 0.30000000000000004, 0]);
  assert.throws(() => parseDistanceMatrix({ ids: ['a', 'b'], matrix: [[0, 0.7], [0.7, 1]] }), /diagonal/);
});

test('matrix measures preserve arbitrary distances and require explicit semantics', () => {
  const matrix = parseDistanceMatrix({
    ids: ['a', 'b', 'c'],
    matrix: [[0, 4, 8], [4, 0, 6], [8, 6, 0]],
    type: 'distance',
    title: 'SNP differences',
    unit: 'SNPs',
  });
  assert.deepEqual([...matrix.matrix], [0, 4, 8, 4, 0, 6, 8, 6, 0]);
  assert.equal(matrix.measure.title, 'SNP differences');
  assert.equal(matrix.measure.unit, 'SNPs');
  const result = buildNetwork(matrix);
  assert.equal(result.stats.measure.title, 'SNP differences');
  assert.deepEqual(result.graph.edges().map((key) => result.graph.getEdgeAttribute(key, 'weight')).sort((a, b) => a - b), [4, 6]);

  const unitEdge = buildNetwork(parseDistanceMatrix({ ids: ['a', 'b'], matrix: [[0, 1], [1, 0]] }));
  assert.equal(unitEdge.graph.size, 1);
  assert.equal(unitEdge.graph.getEdgeAttribute(unitEdge.graph.edges()[0], 'weight'), 1);

  const fractional = parseDistanceMatrix({ ids: ['a', 'b'], matrix: [[0, 1.75], [1.75, 0]] });
  assert.equal(fractional.matrixClass, 'mixed');
  assert.equal(buildNetwork(fractional).graph.getEdgeAttribute(buildNetwork(fractional).graph.edges()[0], 'weight'), 1.75);
  assert.throws(() => parseDistanceMatrix({ ids: ['a', 'b'], matrix: [[1, 0.8], [0.8, 1]], type: 'distance' }), /does not match/);
  assert.throws(() => parseDistanceMatrix({ ids: ['a', 'b'], matrix: [[0, 2], [2, 0]], type: 'similarity' }), /does not match/);
  assert.throws(() => parseDistanceMatrix({ ids: ['a', 'b'], matrix: [[1, 1.2], [1.2, 1]], type: 'similarity' }), /Custom similarity/);
});

test('distance scaling preserves deterministic MSN topology and cutoff units stay raw', () => {
  const samples = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const matrix = new Float64Array([0, 2, 2, 2, 0, 3, 2, 3, 0]);
  const scaled = Float64Array.from(matrix, (value) => value * 7.5);
  const first = computeMSNFromDistanceMatrix(samples, matrix).mst;
  const second = computeMSNFromDistanceMatrix(samples, scaled).mst;
  const endpoints = (graph) => graph.edges().map((key) => graph.extremities(key).sort().join('~')).sort();
  assert.deepEqual(endpoints(first), endpoints(second));
  assert.deepEqual(first.edges().map((key) => first.getEdgeAttribute(key, 'weight')).sort((a, b) => a - b), [2, 2]);
  assert.deepEqual(second.edges().map((key) => second.getEdgeAttribute(key, 'weight')).sort((a, b) => a - b), [15, 15]);
  assert.equal(new Set(clusterByDistanceCutoff(first, 1).values()).size, 3);
  assert.equal(new Set(clusterByDistanceCutoff(first, 2).values()).size, 1);
  const disconnectedSentinel = [0, Infinity, Infinity, Infinity, 0, 1, Infinity, 1, 0];
  assert.throws(() => computeMSNFromDistanceMatrix(samples, disconnectedSentinel), /finite nonnegative/);
  assert.throws(() => computeMSNFromDistanceMatrix(samples, disconnectedSentinel, { allowDisconnected: true }), /finite nonnegative/);
});

test('dense-matrix Prim constructs an MSN with the expected minimum total weight', () => {
  const ids = ['a', 'b', 'c', 'd'];
  const matrix = Float64Array.from([
    0, 0.1, 0.8, 0.9,
    0.1, 0, 0.2, 0.7,
    0.8, 0.2, 0, 0.3,
    0.9, 0.7, 0.3, 0,
  ]);
  const { mst } = computeMSNFromDistanceMatrix(ids.map(id => ({ id })), matrix);
  assert.equal(mst.size, 3);
  assert.deepEqual(mst.edges().map(key => mst.extremities(key).sort().join('-')).sort(), ['a-b', 'b-c', 'c-d']);
  assert.ok(Math.abs(mst.edges().reduce((sum, key) => sum + mst.getEdgeAttribute(key, 'weight'), 0) - 0.6) < 1e-12);
});

test('network edges retain mutation counts and distance graphs retain eligible edges', () => {
  const dataset = parseFasta('>a\nAAAA\n>b\nAAAT\n>c\nTTTT');
  const result = buildNetwork(dataset, { measure: { mode: 'proportion' } });
  const edge = result.graph.edges().map((key) => result.graph.getEdgeAttributes(key)).find((attrs) => attrs.mutationCount === 1);
  assert.equal(edge.mutationCount, 1);
  const generic = graphFromDistanceMatrix(result.graph.nodes().map((id) => result.graph.getNodeAttributes(id)), result.distanceMatrix, { maxWeight: 0.3, mutationMatrix: result.mutationMatrix });
  assert.equal(generic.order, 3);
  assert.equal(generic.size, 1);
  assert.equal(generic.getEdgeAttribute(generic.edges()[0], 'mutationCount'), 1);
});

test('reticulation add-back uses shortest weighted paths and fixed base max edge', () => {
  const samples = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  const matrix = Float64Array.from([
    0, 0.1, 0.1, 0.4,
    0.1, 0, 0.1, 0.3,
    0.1, 0.1, 0, 0.1,
    0.4, 0.3, 0.1, 0,
  ]);
  const { mst } = computeMSNFromDistanceMatrix(samples, matrix);
  const graph = addReticulationEdges(mst, samples, matrix, { includeTies: true, tau: 0 });
  assert.ok(graph.size > mst.size);
  const reticulated = addReticulationEdges(mst, samples, matrix, { includeReticulations: true, tau: 0.1 });
  assert.ok(reticulated.size >= mst.size);
});

test('genotype nodes preserve member IDs and metadata; matrix nodes stay distinct', () => {
  const dataset = parseFasta('>a\nACGT\n>b\nACGT\n>c\nTCGT');
  const result = buildNetwork(dataset, { metadata: [{ id: 'a', population: 'North' }, { id: 'b', population: 'South' }, { id: 'unknown' }] });
  assert.equal(result.graph.order, 2);
  assert.deepEqual(result.graph.getNodeAttribute('a', 'sampleIds'), ['a', 'b']);
  assert.equal(result.graph.getNodeAttribute('a', 'frequency'), 2);
  assert.deepEqual(result.stats.unmatchedMetadata, ['unknown']);
  const matrix = parseDistanceMatrix({ ids: ['a', 'b'], matrix: [[0, 0], [0, 0]] });
  assert.equal(buildNetwork(matrix).graph.order, 2);
});

test('group selection rebuilds the genotype network from only the selected samples', () => {
  const dataset = parseFasta('>a1\nAAAA\n>b1\nAAAA\n>a2\nAAAT\n>b2\nTTTT');
  const metadata = [
    { id: 'a1', group: 'A' }, { id: 'b1', group: 'B' },
    { id: 'a2', group: 'A' }, { id: 'b2', group: 'B' },
  ];
  const result = buildNetwork(dataset, { metadata, sampleIds: ['a1', 'a2'] });
  assert.equal(result.stats.samples, 2);
  assert.equal(result.stats.genotypes, 2);
  assert.deepEqual(result.stats.allSampleIds, ['a1', 'b1', 'a2', 'b2']);
  assert.deepEqual(result.graph.nodes().sort(), ['a1', 'a2']);
  assert.deepEqual(result.graph.getNodeAttribute('a1', 'sampleIds'), ['a1']);
});

test('group selection extracts the matching rows and columns from a precomputed matrix', () => {
  const dataset = parseDistanceMatrix({
    ids: ['a', 'b', 'c'],
    matrix: [[0, 0.4, 0.2], [0.4, 0, 0.3], [0.2, 0.3, 0]],
  });
  const result = buildNetwork(dataset, { sampleIds: ['a', 'c'] });
  assert.deepEqual(result.graph.nodes().sort(), ['a', 'c']);
  assert.equal(result.graph.getEdgeAttribute(result.graph.edges()[0], 'weight'), 0.2);
  assert.deepEqual(result.stats.allSampleIds, ['a', 'b', 'c']);
});

test('cluster aggregation has sample-weighted missing rates and metadata summaries', () => {
  const graph = new Graph({ type: 'undirected' });
  graph.addNode('a', { frequency: 3, missingRate: 0.1, sampleIds: ['a1', 'a2', 'a3'], records: [{ id: 'a1', age: 2, pop: 'North' }, { id: 'a2', age: 4, pop: 'North' }, { id: 'a3', age: 6, pop: 'South' }] });
  graph.addNode('b', { frequency: 1, missingRate: 0.5, sampleIds: ['b1'], records: [{ id: 'b1', age: 8, pop: 'South' }] });
  graph.addUndirectedEdge('a', 'b', { weight: 0.1 });
  const collapsed = collapseToClusterGraph(graph, new Map([['a', 'C1'], ['b', 'C1']]));
  const node = collapsed.getNodeAttributes('C1');
  assert.equal(node.frequency, 4); assert.equal(node.sampleIds.length, 4);
  assert.ok(Math.abs(node.missingRate - 0.2) < 1e-12);
  assert.equal(node.summary.age.mean, 5); assert.equal(node.summary.age.variance, 5);
  assert.deepEqual(node.summary.pop.proportions, { North: 0.5, South: 0.5 });
  assert.throws(() => collapseToClusterGraph(graph, new Map()), /Missing cluster/);
  assert.equal(graphologyToD3(graph).links[0].source, 'a');
});

test('display clusters expand independently and preserve singleton IDs', () => {
  const graph = new Graph({ type: 'undirected' });
  graph.addNode('a', { sampleIds: ['a', 'b'], records: [{ id: 'a' }, { id: 'b' }], frequency: 2 });
  graph.addNode('c', { sampleIds: ['c'], records: [{ id: 'c' }], frequency: 1 });
  graph.addNode('d', { sampleIds: ['d', 'e'], records: [{ id: 'd' }, { id: 'e' }], frequency: 2 });
  graph.addUndirectedEdge('a', 'c', { weight: 0.2 });
  graph.addUndirectedEdge('c', 'd', { weight: 0.3 });

  const display = deriveDisplayGraph({ graph, hidden: new Set(), distanceCutoff: 0, globalExpanded: false, overrides: new Map([['C1', true], ['C3', false]]) });
  assert.deepEqual(display.rendered.nodes.map(({ id }) => id).sort(), ['C3', 'a', 'b', 'c']);
  assert.equal(display.rendered.nodes.find(({ id }) => id === 'a').clusterId, 'C1');

  const onlySecondClusterExpanded = deriveDisplayGraph({ graph, hidden: new Set(), distanceCutoff: 0, globalExpanded: false, overrides: new Map([['C3', true]]) });
  assert.deepEqual(onlySecondClusterExpanded.rendered.nodes.map(({ id }) => id).sort(), ['C1', 'c', 'd', 'e']);

  const preservedExpansion = new Map([['C1', true]]);
  deriveDisplayGraph({ graph, hidden: new Set(), distanceCutoff: 0, globalExpanded: false, overrides: preservedExpansion });
  deriveDisplayGraph({ graph, hidden: new Set(), distanceCutoff: 0.3, globalExpanded: false, overrides: preservedExpansion });
  assert.equal(preservedExpansion.get('C1'), true);

  const hidden = deriveDisplayGraph({ graph, hidden: new Set(['b']), distanceCutoff: 0, globalExpanded: true, overrides: new Map() });
  assert.deepEqual(hidden.rendered.nodes.map(({ id }) => id).sort(), ['a', 'c', 'd', 'e']);
});

test('metadata CSV supports quoting, numeric conversion, and missing values', () => {
  const rows = parseMetadata('sample_id,population,age\n__proto__,"North, coastal",2\nb,South,', { sampleIds: ['__proto__', 'b'] });
  assert.equal(rows[0].population, 'North, coastal'); assert.equal(rows[0].age, 2);
  assert.equal(parseMetadata('id,label\na,"<img src=x onerror=alert(1)>"', { idColumn: 'id', sampleIds: ['a'] })[0].label, '<img src=x onerror=alert(1)>');
  const idColumns = 'sample_id,accession,population\na,a2,North';
  assert.deepEqual(findMetadataIdColumns(idColumns, ['a', 'a2']), ['sample_id', 'accession']);
  assert.equal(parseMetadata(idColumns, { sampleIds: ['a', 'a2'] })[0].id, 'a');
  assert.deepEqual(parseMetadata(idColumns, { sampleIds: ['a', 'a2'], idColumn: 'accession' })[0], { id: 'a2', sample_id: 'a', population: 'North' });
  assert.equal(summarizeMetadata(rows).age.missing, 1);
  assert.throws(() => parseMetadata('sample,value\na,1'), /matching loaded sample IDs/);
  assert.equal(parseMetadata('id,sample_id,value\na,a,1', { sampleIds: ['a'] })[0].id, 'a');
  assert.throws(() => parseMetadata('id,x\na,1\na,2', { sampleIds: ['a'] }), /unique/);
  assert.throws(() => buildNetwork(parseFasta('>a\nAC\n>b\nAT'), { metadata: [{ id: 'outside' }] }), /matching loaded sample IDs/);
  const dates = parseMetadata('id,collected\na,2024-01-03\nb,2024-02-10', { idColumn: 'id', sampleIds: ['a', 'b'] });
  assert.equal(typeof dates[0].collected, 'string');
  assert.deepEqual(summarizeMetadata(dates).collected, { type: 'date', count: 2, missing: 0, min: '2024-01-03T00:00:00.000Z', max: '2024-02-10T00:00:00.000Z' });
});

test('direct dataset inputs are validated even when identical profiles collapse to one node', () => {
  assert.throws(() => buildNetwork({ samples: [{ id: 'a', sequence: 'X' }] }), /Invalid DNA/);
  assert.throws(() => buildNetwork({ samples: [{ id: 'a', sequence: 'A' }, { id: 'b', sequence: 'AA' }] }), /equal lengths/);
  assert.equal(buildNetwork({ samples: [{ id: 'a', sequence: 'acgR' }, { id: 'b', sequence: 'ACGN' }] }).graph.order, 1);
});
