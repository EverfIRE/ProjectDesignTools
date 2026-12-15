export function makeDxfFixture(extraEntities = []) {
  const pairs = [
    [999, 'Synthetic DXF'],
    [0, 'SECTION'], [2, 'HEADER'], [9, '$ACADVER'], [1, 'AC1015'], [0, 'ENDSEC'],
    [0, 'SECTION'], [2, 'TABLES'], [0, 'TABLE'], [2, 'LAYER'], [70, 2],
    [0, 'LAYER'], [2, 'Layout'], [70, 0], [62, 5],
    [0, 'LAYER'], [2, 'Hidden'], [70, 0], [62, -7],
    [0, 'ENDTAB'], [0, 'ENDSEC'],
    [0, 'SECTION'], [2, 'ENTITIES'],
    [0, 'LINE'], [8, 'Layout'], [10, 0], [20, 0], [11, 50], [21, 25],
    [0, 'CIRCLE'], [10, 20], [20, 10], [40, 5],
    [0, 'ARC'], [10, 20], [20, 20], [40, 10], [50, 350], [51, 20],
    [0, 'LWPOLYLINE'], [90, 3], [70, 1], [10, -10], [20, -5], [42, 1],
    [10, 0], [20, -5], [10, 5], [20, 0],
    [0, 'POLYLINE'], [70, 1], [0, 'VERTEX'], [10, -8], [20, 0],
    [0, 'VERTEX'], [10, -2], [20, 7], [0, 'VERTEX'], [10, 0], [20, 4], [0, 'SEQEND'],
    [0, 'TEXT'], [10, 5], [20, 6], [40, 2], [1, '截面 <图>'],
    [0, 'LINE'], [8, 'Hidden'], [10, 200], [20, 300], [11, 400], [21, 500],
    ...extraEntities,
    [0, 'ENDSEC'], [0, 'EOF'],
  ];
  return Buffer.from(pairs.flat().join('\r\n') + '\r\n');
}

export function makeDxfBlockFixture({ extraBlocks = [], extraEntities = [], arraySize = 2, columnSpacing = 10 } = {}) {
  const pairs = [
    [0, 'SECTION'], [2, 'TABLES'], [0, 'TABLE'], [2, 'LAYER'], [70, 3],
    [0, 'LAYER'], [2, 'On'], [70, 0], [62, 7],
    [0, 'LAYER'], [2, 'Off'], [70, 0], [62, -7],
    [0, 'LAYER'], [2, 'Frozen'], [70, 1], [62, 7],
    [0, 'ENDTAB'], [0, 'ENDSEC'],
    [0, 'SECTION'], [2, 'BLOCKS'],
    [0, 'BLOCK'], [2, 'Outer'], [10, 2], [20, 3],
    [0, 'INSERT'], [2, 'INNER'], [8, '0'], [10, 3], [20, 5],
    [0, 'INSERT'], [2, 'INNER'], [8, 'Frozen'], [10, -100], [20, -200],
    [0, 'ENDBLK'],
    [0, 'BLOCK'], [2, 'Inner'], [10, 5], [20, 7],
    [0, 'LINE'], [8, '0'], [10, 5], [20, 7], [11, 7], [21, 8],
    [0, 'CIRCLE'], [8, '0'], [10, 6], [20, 7.5], [40, 0.5],
    [0, 'LINE'], [8, 'Frozen'], [10, -600], [20, 800], [11, 900], [21, 1200],
    [0, 'ENDBLK'], ...extraBlocks, [0, 'ENDSEC'],
    [0, 'SECTION'], [2, 'ENTITIES'],
    [0, 'INSERT'], [2, 'outer'], [8, 'On'], [10, 100], [20, 200], [41, 2], [42, 3],
    [50, 90], [70, arraySize], [71, 2], [44, columnSpacing], [45, 20],
    ...extraEntities, [0, 'ENDSEC'], [0, 'EOF'],
  ];
  return Buffer.from(pairs.flat().join('\r\n') + '\r\n');
}
